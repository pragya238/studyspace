import { WebWorkerMLCEngineHandler } from '@mlc-ai/web-llm';
const report = text => self.postMessage({ kind: 'initProgressCallback', uuid: '', content: { progress: 0, timeElapsed: 0, text } });
report('AI worker ready. Connecting to model files…');
const originalFetch = self.fetch.bind(self);
self.fetch = async (input, options) => {
  const url = typeof input === 'string' ? input : input.url || String(input);
  const name = new URL(url, self.location.href).pathname.split('/').pop();
  report(`Downloading model file: ${name}`);
  return originalFetch(input, { ...options, signal: options?.signal || AbortSignal.timeout(60000) });
};
const handler = new WebWorkerMLCEngineHandler();
self.onmessage = event => handler.onmessage(event);
