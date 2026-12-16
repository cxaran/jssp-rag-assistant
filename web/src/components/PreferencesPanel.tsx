import React, { useState } from 'react';
import { SlidersHorizontal, Plus, X } from 'lucide-react';
import type { OperatorPreference } from '@jssp/shared';

interface PreferencesPanelProps {
  preferences: OperatorPreference[];
  numJobs: number;
  onAddPreference: (pref: OperatorPreference) => void;
  onRemovePreference: (id: string) => void;
}

export const PreferencesPanel: React.FC<PreferencesPanelProps> = ({
  preferences,
  numJobs,
  onAddPreference,
  onRemovePreference,
}) => {
  const [description, setDescription] = useState('');
  const [priorityJobId, setPriorityJobId] = useState('');
  const [priority, setPriority] = useState<'high' | 'medium' | 'low'>('high');

  const handleAdd = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = description.trim();
    if (!trimmed) return;
    const jobNum = priorityJobId ? Number(priorityJobId) : undefined;
    onAddPreference({
      id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      description: trimmed,
      priorityJobId: Number.isInteger(jobNum) && jobNum! > 0 ? jobNum : undefined,
      priority,
    });
    setDescription('');
    setPriorityJobId('');
  };

  return (
    <section className="card prefs-card">
      <div className="card-header">
        <div className="card-title">
          <SlidersHorizontal size={16} />
          <span>Preferencias del operador</span>
        </div>
        <span className="muted-count">{preferences.length}</span>
      </div>

      <form className="pref-form" onSubmit={handleAdd}>
        <input
          type="text"
          className="input"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Ej. Que el trabajo 2 termine primero (mayor ganancia)"
        />
        <div className="pref-controls">
          <input
            type="number"
            min={1}
            max={numJobs || 999}
            className="input input-sm"
            value={priorityJobId}
            onChange={(e) => setPriorityJobId(e.target.value)}
            placeholder="ID Trabajo (opc.)"
          />
          <select
            className="select select-sm"
            value={priority}
            onChange={(e) =>
              setPriority(e.target.value as 'high' | 'medium' | 'low')
            }
          >
            <option value="high">Alta</option>
            <option value="medium">Media</option>
            <option value="low">Baja</option>
          </select>
          <button type="submit" className="btn btn-primary btn-sm">
            <Plus size={14} />
            Agregar
          </button>
        </div>
      </form>

      {preferences.length > 0 ? (
        <ul className="pref-list">
          {preferences.map((pref) => (
            <li key={pref.id} className={`pref-item pref-${pref.priority}`}>
              <div className="pref-text">
                {pref.priorityJobId && (
                  <span className="job-tag">Trabajo {pref.priorityJobId}</span>
                )}
                <span>{pref.description}</span>
              </div>
              <button
                type="button"
                className="btn-icon"
                onClick={() => onRemovePreference(pref.id)}
                title="Eliminar preferencia"
              >
                <X size={13} />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="empty-mini">
          Las preferencias se guardan en este navegador para el experimento activo y se envían a Gemini con cada consulta.
        </p>
      )}
    </section>
  );
};
