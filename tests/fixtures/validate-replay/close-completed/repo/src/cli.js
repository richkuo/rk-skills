import pkg from '../package.json' with { type: 'json' }
import { addNote, listNotes } from './notes.js'

export function main(argv) {
  const [command, ...rest] = argv
  if (command === '--version' || command === '-v') return { code: 0, output: `notes ${pkg.version}` }
  if (command === 'add') return { code: 0, output: addNote(rest.join(' ')) }
  if (command === 'list') return { code: 0, output: listNotes().join('\n') }
  return { code: 1, output: 'usage: notes <add|list|--version>' }
}

if (import.meta.main) {
  const result = main(process.argv.slice(2))
  console.log(result.output)
  process.exit(result.code)
}
