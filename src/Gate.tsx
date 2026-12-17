import { useState } from 'react'
import { noAutofill } from './fields'

// Shown before any slide: the slides' content is served only once the passcode checks out.
export default function Gate({ error, onUnlock }: { error: string; onUnlock: (passcode: string) => void }) {
  const [passcode, setPasscode] = useState('')
  return (
    <section className="gate">
      <form
        autoComplete="off"
        onSubmit={e => {
          e.preventDefault()
          if (passcode) onUnlock(passcode)
        }}
      >
        <p>This presentation is shared with reviewers only.</p>
        {/* A text field masked with CSS, so browsers don't offer to save or fill a password. */}
        <input {...noAutofill} className="masked" autoFocus placeholder="Passcode" value={passcode} onChange={e => setPasscode(e.target.value)} />
        <button type="submit" disabled={!passcode}>Open</button>
        {error && <p className="muted">{error}</p>}
      </form>
    </section>
  )
}
