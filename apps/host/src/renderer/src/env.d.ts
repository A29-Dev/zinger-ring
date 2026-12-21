/// <reference types="vite/client" />
interface Window {
  zinger: { getConfig: () => Promise<{ serverUrl: string; hostToken: string; bots: number }> };
}
