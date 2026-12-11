import { createGoogleGenerativeAI } from '@ai-sdk/google';

export const AVAILABLE_GEMINI_MODELS = [
  {
    id: 'gemini-2.5-flash',
    label: 'Gemini 2.5 Flash (Recomendado)',
  },
  {
    id: 'gemini-2.5-pro',
    label: 'Gemini 2.5 Pro',
  },
  {
    id: 'gemini-2.0-flash',
    label: 'Gemini 2.0 Flash',
  },
] as const;

export function createGeminiModel(apiKey: string, modelId: string) {
  const google = createGoogleGenerativeAI({ apiKey });
  return google(modelId);
}
