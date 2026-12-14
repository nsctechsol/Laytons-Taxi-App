/** Provider settings as the process actually received them.

systemd keeps a trailing carriage return from a Windows-saved env file, and a
quoted value can survive into the process environment. Either one makes Twilio
or the mailbox reject a token that looks right in the file.
*/
export function readProviderEnv(name: string): string {
  let value = (process.env[name] ?? '').replace(/^\uFEFF/, '').replace(/\r/g, '').trim();
  if (value.length >= 2) {
    const quote = value[0];
    if ((quote === '"' || quote === "'") && value.endsWith(quote)) {
      value = value.slice(1, -1).trim();
    }
  }
  return value;
}

export function englishList(items: string[]): string {
  if (items.length <= 1) return items[0] || '';
  if (items.length === 2) return `${items[0]} and ${items[1]}`;
  return `${items.slice(0, -1).join(', ')}, and ${items[items.length - 1]}`;
}
