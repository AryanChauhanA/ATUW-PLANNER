import { test } from 'node:test'
import assert from 'node:assert/strict'

async function audio(t, state = 'suspended') {
  const contexts = []
  class Context {
    constructor() { this.state = state; this.currentTime = 1; this.starts = []; this.frequencies = []; contexts.push(this) }
    resume() { this.currentTime = 20; this.state = 'running'; return Promise.resolve() }
    createOscillator() {
      return { frequency: { setValueAtTime: value => this.frequencies.push(value), exponentialRampToValueAtTime() {} }, connect() {}, start: when => this.starts.push(when), stop() {} }
    }
    createGain() { return { gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} }, connect() {} } }
  }
  const previous = globalThis.window
  globalThis.window = { AudioContext: Context }
  t.after(() => { if (previous === undefined) delete globalThis.window; else globalThis.window = previous })
  return { contexts, sounds: await import(`../src/utils/audio.js?case=${Math.random()}`), Context }
}

test('first audio resumes before scheduling; repeat sounds reuse context and preserve tones', async t => {
  const { contexts, sounds } = await audio(t)
  await sounds.playChime()
  await sounds.playCreate()
  await sounds.playWarning()
  assert.equal(contexts.length, 1)
  assert.deepEqual(contexts[0].starts, [20, 20, 20, 20])
  assert.deepEqual(contexts[0].frequencies, [880, 1108.73, 600, 150])
  contexts[0].state = 'closed'
  await sounds.playCreate()
  assert.equal(contexts.length, 2)
})

test('blocked audio expires without a late burst; a subsequent interaction can play', async t => {
  const { contexts, sounds, Context } = await audio(t)
  let release
  Context.prototype.resume = function () { return new Promise(resolve => { release = () => { this.state = 'running'; this.currentTime = 99; resolve() } }) }
  await sounds.playChime()
  assert.deepEqual(contexts[0].starts, [])
  release()
  await Promise.resolve()
  assert.deepEqual(contexts[0].starts, [])
  await sounds.playCreate()
  assert.deepEqual(contexts[0].starts, [99])
})

test('unsupported or rejected audio does not interrupt actions', async t => {
  const { contexts, sounds, Context } = await audio(t)
  Context.prototype.resume = () => Promise.reject(new Error('Permission denied'))
  t.mock.method(console, 'warn', () => {})
  await sounds.playWarning()
  assert.deepEqual(contexts[0].starts, [])
  delete globalThis.window.AudioContext
  await sounds.playCreate()
})
