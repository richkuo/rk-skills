const notes = []

export function addNote(text) {
  notes.push(text)
  return `added note ${notes.length}`
}

export function listNotes() {
  return notes.map((text, index) => `${index + 1}. ${text}`)
}
