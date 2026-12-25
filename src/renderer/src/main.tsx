import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles.css'
import { App } from './App'
import { Capture } from './Capture'
import { VoiceCapture } from './VoiceCapture'

const isCapture = window.location.hash === '#capture'
const isVoice = window.location.hash === '#voz'
if (isCapture) document.body.style.background = 'transparent'

createRoot(document.getElementById('root')!).render(
  <StrictMode>{isVoice ? <VoiceCapture /> : isCapture ? <Capture /> : <App />}</StrictMode>
)
