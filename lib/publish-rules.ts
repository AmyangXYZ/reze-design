// The least a preset has to say about itself to be published: a name, a
// description and a tag somebody else can read. Checked in the publish dialog
// and again by the route, which is the one that counts.
//
// Counted in letters, so "1", "..." and "😡" say nothing, and a character of
// Chinese, Japanese or Korean counts as two: five of them say what ten letters
// of English do. A character held down ("aaaaaa") counts once.

const WIDE = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u

function weigh(text: string, counted: RegExp): number {
  let n = 0
  for (const ch of text.replace(/(.)\1{2,}/gu, "$1")) if (counted.test(ch)) n += WIDE.test(ch) ? 2 : 1
  return n
}

/** A letter in it, and three letters or digits (two Chinese characters). */
export const nameSaysEnough = (name: string) => /\p{L}/u.test(name) && weigh(name, /[\p{L}\p{N}]/u) >= 3
/** Ten letters (five Chinese characters). */
export const descriptionSaysEnough = (text: string) => weigh(text, /\p{L}/u) >= 10
/** Two letters or digits (one Chinese character: 脸 is a tag). */
export const tagSaysEnough = (tag: string) => weigh(tag, /[\p{L}\p{N}]/u) >= 2
