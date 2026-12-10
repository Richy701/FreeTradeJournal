import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { beforeEach, afterEach, expect, it, vi } from 'vitest';
import { SettingsProvider, useSettings } from './settings-context';
import { SUPPORTED_CURRENCIES } from '@/constants/trading';
const h = vi.hoisted(() => ({ account: null as null | { currency: string }, saved: new Map<string,string>() }));
vi.mock('@/contexts/auth-context', () => ({ useAuth: () => ({ user: {uid:'currency-test'} }) }));
vi.mock('@/contexts/account-context', () => ({ useAccounts: () => ({ activeAccount:h.account }) }));
vi.mock('@/contexts/sync-context', () => ({ onSyncChange: () => () => {} }));
vi.mock('@/hooks/use-demo-guard', () => ({ useDemoGuard: () => () => false }));
vi.mock('@/utils/user-storage', () => ({ markSettingsDirty:vi.fn(), useUserStorage: () => ({getItem:(key:string)=>h.saved.get(key), setItem:(key:string,value:string)=>h.saved.set(key,value)}) }));
let root:Root;
let settings:ReturnType<typeof useSettings>;
function Probe(){settings=useSettings();return null;}
beforeEach(()=>{Object.assign(globalThis,{IS_REACT_ACT_ENVIRONMENT:true});h.account=null;h.saved.clear();root=createRoot(document.createElement('div'));});
afterEach(()=>act(()=>root.unmount()));
it('saves NZD and restores the NZ$ formatter on remount', async()=>{
  await act(async()=>root.render(<SettingsProvider><Probe /></SettingsProvider>));
  await act(async()=>settings.updateSettings({currency:'NZD'}));
  expect(JSON.parse(h.saved.get('settings')!).currency).toBe('NZD');
  expect(settings.getCurrencySymbol()).toBe('NZ$');
  expect(settings.formatCurrency(1234.5)).toBe('+NZ$1,234.50');
  expect(settings.formatCurrency(-12.5)).toBe('-NZ$12.50');
  await act(async()=>root.render(null));
  await act(async()=>root.render(<SettingsProvider><Probe /></SettingsProvider>));
  expect(settings.settings.currency).toBe('NZD');
  expect(settings.formatCurrency(12,false)).toBe('NZ$12.00');
});
it('uses an NZD trading account ahead of the global display preference',async()=>{
  h.account={currency:'NZD'};
  h.saved.set('settings',JSON.stringify({currency:'USD'}));
  await act(async()=>root.render(<SettingsProvider><Probe /></SettingsProvider>));
  expect(settings.getCurrencySymbol()).toBe('NZ$');
  expect(settings.formatCurrency(100)).toBe('+NZ$100.00');
});
it('offers NZD with the correct symbol during onboarding',()=>{
  expect(SUPPORTED_CURRENCIES.find(c=>c.code==='NZD')).toMatchObject({name:'New Zealand Dollar',symbol:'NZ$'});
});
