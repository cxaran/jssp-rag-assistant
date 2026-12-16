import { useCallback, useEffect, useRef, useState } from 'react';
import type { KmGaParams } from '@jssp/shared';
import { errorText, type Comparison, type LabApi } from './client';
import type { ChartTab, Experiment, InstanceInfo, LabResult, RunRecord, RunStatus } from './types';

export type UpdateExperiment = (patch: Partial<Experiment>) => void;
export function useRuns(api: LabApi, experiment: Experiment, update: UpdateExperiment, connected: boolean) {
  const { instance, activeRun, pendingRun, hash } = experiment;
  const [identity, setIdentity] = useState<InstanceInfo>();
  const [records, setRecords] = useState<RunRecord[]>([]);
  const [result, setResult] = useState<LabResult>();
  const [comparison, setComparison] = useState<LabResult>();
  const [report, setReport] = useState<Comparison>();
  const [tab, setTab] = useState<ChartTab>('gantt');
  const [running, setRunning] = useState<RunStatus>();
  const [pollFailed, setPollFailed] = useState(false);
  const [error, setError] = useState('');
  const [starting, setStarting] = useState(false);
  const [reading, setReading] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [comparing, setComparing] = useState(false);
  const [revision, reload] = useState(0);
  const lock = useRef(false);
  const current = useRef(experiment);
  current.current = experiment;
  const refresh = useCallback(() => {
    setError('');
    reload((v) => v + 1);
  }, []);
  const comparisonRequest = useRef<AbortController | null>(null);
  const clearCompare = useCallback(() => {
    comparisonRequest.current?.abort();
    setComparison(undefined);
    setReport(undefined);
    setComparing(false);
  }, []);

  useEffect(() => {
    if (!connected) {
      setIdentity(undefined);
      setRecords([]);
      setResult(undefined);
      setReading(false);
      return;
    }
    const controller = new AbortController();
    const { signal } = controller;
    setReading(true);
    setError('');
    async function sync() {
      const info = await api.describe(instance, signal);
      if (signal.aborted) return;
      const expected = current.current.hash;
      if (expected && info.logical_sha256 !== expected) {
        setIdentity(undefined);
        setRecords([]);
        throw new Error('La huella de la instancia cambió. Ábrela como un experimento nuevo.');
      }
      setIdentity(info);
      if (!expected) update({ hash: info.logical_sha256 });
      const history = await api.search(instance, signal);
      if (signal.aborted) return;
      const matching = history.runs.filter(
        (rec) => rec.logical_sha256 === info.logical_sha256 && rec.feasible,
      );
      setRecords(matching);
      if (!current.current.activeRun && !current.current.pendingRun && matching.length)
        update({ activeRun: matching[0].run_handle });
    }
    sync()
      .catch((e) => {
        if (!signal.aborted) setError(errorText(e));
      })
      .finally(() => {
        if (!signal.aborted) setReading(false);
      });
    return () => controller.abort();
  }, [api, instance, connected, revision, update]);

  useEffect(() => {
    const controller = new AbortController();
    clearCompare();
    setResult(undefined);
    setTab('gantt');
    if (connected && identity && activeRun) {
      api
        .result(activeRun, identity.logical_sha256, controller.signal)
        .then((data) => {
          if (!controller.signal.aborted) setResult(data);
        })
        .catch((e) => {
          if (!controller.signal.aborted) setError(errorText(e));
        });
    }
    return () => {
      controller.abort();
      comparisonRequest.current?.abort();
    };
  }, [api, identity?.logical_sha256, connected, activeRun, clearCompare, revision]);

  // La vida de la corrida es independiente de la del turno de Gemini. Conservar el
  // handle permite cerrar la vista, volver y consultar sin volver a ejecutar.
  useEffect(() => {
    setPollFailed(false);
    if (!pendingRun) {
      setRunning(undefined);
      setCancelling(false);
      return;
    }
    if (!connected) return;
    const controller = new AbortController();
    const { signal } = controller;
    let timer: number;
    async function poll(handle: string) {
      try {
        const state = await api.status(handle, signal);
        if (signal.aborted) return;
        if (hash && state.logical_sha256 !== hash)
          throw new Error('El identificador corresponde a otra instancia.');
        setRunning(state);
        if (!state.finished) {
          timer = window.setTimeout(() => poll(handle), 450);
          return;
        }
        if (state.status === 'OK') {
          update({ activeRun: handle, pendingRun: undefined });
          refresh();
        } else {
          update({ pendingRun: undefined });
          setError(
            state.status === 'CANCELLED' ? 'Corrida cancelada.' : state.error || state.stage || state.status,
          );
        }
      } catch (e) {
        if (!signal.aborted) {
          setPollFailed(true);
          setError(errorText(e));
          setCancelling(false);
        }
      }
    }
    void poll(pendingRun);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [api, hash, pendingRun, connected, update, revision, refresh]);

  async function run(params: KmGaParams) {
    if (lock.current || pendingRun || !identity || !connected) return false;
    lock.current = true;
    setStarting(true);
    setError('');
    try {
      const started = await api.start(instance, params);
      if (!started.run_handle) throw new Error('El servidor no devolvió un identificador de corrida.');
      setRunning(started);
      update({ pendingRun: started.run_handle, params });
      return true;
    } catch (e) {
      setError(errorText(e));
      return false;
    } finally {
      lock.current = false;
      setStarting(false);
    }
  }
  async function cancel() {
    if (!pendingRun || cancelling) return;
    setCancelling(true);
    try {
      await api.cancel(pendingRun);
    } catch (e) {
      setError(errorText(e));
      setCancelling(false);
    }
  }
  function open(handle: string) {
    setError('');
    setTab('gantt');
    if (activeRun === handle && !result) refresh();
    else if (activeRun !== handle) update({ activeRun: handle });
  }
  async function compare(handle: string) {
    if (!result || !identity || handle === result.run_handle) return;
    clearCompare();
    setError('');
    setComparing(true);
    setTab('compare');
    const controller = new AbortController();
    comparisonRequest.current = controller;
    try {
      const [other, summary] = await Promise.all([
        api.result(handle, identity.logical_sha256, controller.signal),
        api.compare(result.run_handle, handle, controller.signal),
      ]);
      if (controller.signal.aborted) return;
      if (!summary.same_instance) throw new Error('La comparación requiere la misma instancia.');
      setComparison(other);
      setReport(summary);
    } catch (e) {
      if (!controller.signal.aborted) setError(errorText(e));
    } finally {
      if (!controller.signal.aborted) setComparing(false);
    }
  }
  return {
    identity,
    records,
    result,
    comparison,
    report,
    tab,
    setTab,
    running,
    pollFailed,
    error,
    setError,
    starting,
    reading,
    cancelling,
    comparing,
    refresh,
    run,
    cancel,
    open,
    compare,
    clearCompare,
  };
}
export type Runs = ReturnType<typeof useRuns>;
