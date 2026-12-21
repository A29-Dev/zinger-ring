import { contextBridge, ipcRenderer } from 'electron';

export type HostConfig = { serverUrl: string; hostToken: string; bots: number };

contextBridge.exposeInMainWorld('zinger', {
  getConfig: (): Promise<HostConfig> => ipcRenderer.invoke('config:get'),
});
