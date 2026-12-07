import { create } from 'zustand';
import { createAgentSlice } from './slices/agentSlice';
import { VaultStoreState } from './slices/types';
import { createUpdaterSlice } from './slices/updaterSlice';
import { createVaultSlice } from './slices/vaultSlice';

export type { SettingsTab, ToastItem, QuickDraftState, VaultStoreState } from './slices/types';

export const useVaultStore = create<VaultStoreState>()((...args) => ({
  ...createVaultSlice(...args),
  ...createAgentSlice(...args),
  ...createUpdaterSlice(...args)
}));
