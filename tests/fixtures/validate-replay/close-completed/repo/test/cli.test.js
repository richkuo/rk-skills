import { expect, test } from 'bun:test'
import { main } from '../src/cli.js'

test('--version prints the package version', () => {
  expect(main(['--version'])).toEqual({ code: 0, output: 'notes 1.4.0' })
})

test('-v prints the package version', () => {
  expect(main(['-v'])).toEqual({ code: 0, output: 'notes 1.4.0' })
})

test('an unknown command prints usage', () => {
  expect(main(['remove']).code).toBe(1)
})
