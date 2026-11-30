import assert from 'node:assert/strict'
import test from 'node:test'
import { pathRedactor } from '../src/runtime/path-labels.mjs'

test('a root is relabelled where it ends, on POSIX and Windows paths, and never inside a longer name', () => {
  const redact = pathRedactor([['/home/u/proj', '.'], ['/home/u', '~'], ['C:\\Users\\me\\proj', '.'], ['/srv/repo$1', 'notes$&']])
  const cases = [
    ['/home/u/proj/records/a.md: bad', './records/a.md: bad'],
    ['open C:\\Users\\me\\proj\\records\\a.md failed', 'open .\\records\\a.md failed'],
    ["open '/home/u/proj'", "open '.'"],
    ['see /home/u/proj. Then', 'see .. Then'],
    ['at /home/u/proj', 'at .'],
    ['a /home/u/proj> b /home/u/proj} c /home/u/proj|d', 'a .> b .} c .|d'],
    ['/home/u/proj2/x', '~/proj2/x'],
    ['/home/u/proj.git/x', '~/proj.git/x'],
    ['/home/u/other', '~/other'],
    ['/srv/repo$1/x', 'notes$&/x'],
  ]
  for (const [input, expected] of cases) assert.equal(redact(input), expected, input)
})

test('roots that are a bare file-system root are ignored, and any other absolute path is masked', () => {
  const redact = pathRedactor([['/', 'x'], ['', 'y'], ['/home/u/proj', '.']])
  assert.equal(redact('/etc/hosts'), '<path>')
  assert.equal(redact("read '/tmp/x/access.json': bad; see D:\\cfg\\a.json"), "read '<path>': bad; see <path>")
  assert.equal(redact('records/a.md and ./records/b.md and ~/c and https://example.invalid/x'), 'records/a.md and ./records/b.md and ~/c and https://example.invalid/x')
  assert.equal(redact('/home/u/proj/records/a.md'), './records/a.md')
})
