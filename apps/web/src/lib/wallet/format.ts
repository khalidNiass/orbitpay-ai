export function shortAddress(address: string): string {
  if (address.length <= 12) return address;
  return `${address.slice(0, 4)}…${address.slice(-4)}`;
}

export function formatFetchedAt(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return `${date.toISOString().slice(0, 19).replace('T', ' ')} UTC`;
}

export function describeWalletNetwork(network: string | null): string {
  switch (network) {
    case 'PUBLIC':
      return 'Stellar Mainnet';
    case 'TESTNET':
      return 'Stellar Testnet';
    case 'FUTURENET':
      return 'Stellar Futurenet';
    case 'STANDALONE':
      return 'Custom Stellar network';
    default:
      return network ?? 'Unknown network';
  }
}
