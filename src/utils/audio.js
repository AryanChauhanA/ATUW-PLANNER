// Share a context and resume before scheduling. Drop blocked sounds rather than
// playing a delayed burst when permission is eventually granted.
let context
const sound = async render => {
  let timer
  try {
    const AudioContext = window.AudioContext || window.webkitAudioContext
    if (!AudioContext) return
    if (!context || context.state === 'closed') context = new AudioContext({ latencyHint: 'interactive' })
    const ctx = context
    if (ctx.state !== 'running') {
      const ready = await Promise.race([
        ctx.resume().then(() => true),
        new Promise(resolve => { timer = setTimeout(() => resolve(false), 250) }),
      ])
      if (!ready || ctx.state !== 'running') return
    }
    render(ctx)
  } catch (error) { console.warn('Audio skipped', error) }
  finally { clearTimeout(timer) }
}

// 1. Task Completed (The original bell)
export const playChime = () => sound(ctx => {
    const osc1 = ctx.createOscillator()
    const osc2 = ctx.createOscillator()
    const gainNode = ctx.createGain()

    osc1.type = 'sine'
    osc2.type = 'triangle'
    osc1.frequency.setValueAtTime(880, ctx.currentTime) 
    osc2.frequency.setValueAtTime(1108.73, ctx.currentTime) 

    gainNode.gain.setValueAtTime(0, ctx.currentTime)
    gainNode.gain.linearRampToValueAtTime(0.15, ctx.currentTime + 0.05)
    gainNode.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.6)

    osc1.connect(gainNode)
    osc2.connect(gainNode)
    gainNode.connect(ctx.destination)
    osc1.start(ctx.currentTime)
    osc2.start(ctx.currentTime)
    osc1.stop(ctx.currentTime + 0.6)
    osc2.stop(ctx.currentTime + 0.6)
})

// 2. Task Created (A quick, satisfying pop)
export const playCreate = () => sound(ctx => {
    const osc = ctx.createOscillator()
    const gainNode = ctx.createGain()

    osc.type = 'sine'
    osc.frequency.setValueAtTime(600, ctx.currentTime)
    osc.frequency.exponentialRampToValueAtTime(300, ctx.currentTime + 0.1) // Pitch drops quickly

    gainNode.gain.setValueAtTime(0, ctx.currentTime)
    gainNode.gain.linearRampToValueAtTime(0.1, ctx.currentTime + 0.01)
    gainNode.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.15)

    osc.connect(gainNode)
    gainNode.connect(ctx.destination)
    osc.start(ctx.currentTime)
    osc.stop(ctx.currentTime + 0.15)
})

// 3. Danger / Wipe (A low warning buzz)
export const playWarning = () => sound(ctx => {
    const osc = ctx.createOscillator()
    const gainNode = ctx.createGain()

    osc.type = 'sawtooth' // Harsher waveform
    osc.frequency.setValueAtTime(150, ctx.currentTime) // Low pitch

    gainNode.gain.setValueAtTime(0, ctx.currentTime)
    gainNode.gain.linearRampToValueAtTime(0.1, ctx.currentTime + 0.05)
    gainNode.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.5)

    osc.connect(gainNode)
    gainNode.connect(ctx.destination)
    osc.start(ctx.currentTime)
    osc.stop(ctx.currentTime + 0.5)
})