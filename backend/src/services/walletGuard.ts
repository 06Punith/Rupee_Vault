import { getWalletPaiseBalance } from '../db/repository.js';

export function assertWalletUsable(wallet: any, label = 'Wallet'): void {
  if (!wallet) throw new Error(`${label} not found.`);
  if (wallet.frozen) throw new Error(`${label} is frozen.`);
}

export function assertWalletHasPaise(wallet: any, amountInr: number, label = 'Wallet'): void {
  assertWalletUsable(wallet, label);
  const required = Math.round(Number(amountInr || 0) * 100);
  if (getWalletPaiseBalance(wallet) < required) {
    throw new Error(`${label} balance is insufficient for ₹${Number(amountInr || 0).toFixed(2)}.`);
  }
}
