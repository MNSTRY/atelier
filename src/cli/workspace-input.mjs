import { parseJsonRequest } from './command-failure.mjs'

export async function readWorkspaceInput() {
  const chunks = []
  let size = 0
  for await (const chunk of process.stdin) {
    size += chunk.length
    if (size > 128 * 1024) throw new Error('Workspace input exceeds 128 KiB')
    chunks.push(chunk)
  }
  return parseJsonRequest(Buffer.concat(chunks), 'workspace input')
}
