/**
 * The only ChatGPT endpoints the extension may call: GET only, read-only.
 * The panel builds paths with `paths`; the content script refuses anything `isAllowedPath` rejects.
 */
const ID = '[A-Za-z0-9-]{8,64}'
const CURSOR = '[A-Za-z0-9%._~-]{1,512}'
/** File ids from image pointers: `file_…` (sediment) or `file-…` (file-service). Same rule as core/assets isFileId. */
const FILE_ID = 'file[-_][A-Za-z0-9_-]{4,80}'

const ALLOWED: readonly RegExp[] = [
  /^\/backend-api\/conversations\?offset=\d{1,6}&limit=\d{1,3}&order=updated$/,
  new RegExp(`^/backend-api/conversation/${ID}$`),
  new RegExp(`^/backend-api/gizmos/snorlax/sidebar\\?conversations_per_gizmo=0(?:&cursor=${CURSOR})?$`),
  new RegExp(`^/backend-api/gizmos/g-p-[A-Za-z0-9]{1,64}/conversations\\?cursor=${CURSOR}&limit=\\d{1,3}$`),
]

/**
 * File metadata with a signed download link, two query forms.
 * Only the content script's own file download uses these; the panel cannot request them (`cce:get` refuses),
 * so signed links never leave the ChatGPT tab.
 */
const FILE_META: readonly RegExp[] = [
  new RegExp(`^/backend-api/files/download/${FILE_ID}\\?post_id=&inline=false$`),
  new RegExp(`^/backend-api/files/download/${FILE_ID}\\?conversation_id=${ID}&inline=false$`),
]

export const isAllowedPath = (path: string): boolean => ALLOWED.some((r) => r.test(path))

export const isFileMetaPath = (path: string): boolean => FILE_META.some((r) => r.test(path))

export const isConversationId = (id: string): boolean => new RegExp(`^${ID}$`).test(id)

export const isFileIdPath = (id: string): boolean => new RegExp(`^${FILE_ID}$`).test(id)

export const paths = {
  conversations: (offset: number, limit = 100): string => `/backend-api/conversations?offset=${Math.max(0, Math.floor(offset))}&limit=${limit}&order=updated`,
  conversation: (id: string): string => {
    if (!isConversationId(id)) throw new Error('invalid conversation id')
    return `/backend-api/conversation/${id}`
  },
  projects: (cursor: string | null): string =>
    `/backend-api/gizmos/snorlax/sidebar?conversations_per_gizmo=0${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`,
  projectChats: (projectId: string, cursor: string, limit = 50): string => {
    if (!/^g-p-[A-Za-z0-9]{1,64}$/.test(projectId)) throw new Error('invalid project id')
    return `/backend-api/gizmos/${projectId}/conversations?cursor=${encodeURIComponent(cursor)}&limit=${limit}`
  },
  /** File metadata + signed `download_url`. The spike confirmed the `post_id` form; `conversation_id` is the fallback. */
  fileDownload: (fileId: string, conversationId: string | null = null): string => {
    if (!isFileIdPath(fileId)) throw new Error('invalid file id')
    if (conversationId !== null && !isConversationId(conversationId)) throw new Error('invalid conversation id')
    return conversationId === null
      ? `/backend-api/files/download/${fileId}?post_id=&inline=false`
      : `/backend-api/files/download/${fileId}?conversation_id=${conversationId}&inline=false`
  },
}
