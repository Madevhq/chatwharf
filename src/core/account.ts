/** Account fingerprint: stable, one-way, non-identifying. */
const PREFIX = 'cce-account-v1:'

export async function accountFingerprint(userId: string): Promise<string> {
  if (!userId) throw new Error('accountFingerprint: empty user id')
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(PREFIX + userId))
  const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
  return `acct_${hex.slice(0, 16)}`
}
