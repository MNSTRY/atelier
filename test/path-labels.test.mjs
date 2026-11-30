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

test('roots that are a bare file-system root are ignored', () => {
  assert.equal(pathRedactor([['/', 'x'], ['', 'y']])('/etc/hosts'), '/etc/hosts')
})
