import './labels-guard'
import { engine } from '@tinycld/core/server/internal/classifier/engine'
import { provideClassifier } from '@tinycld/core/server/internal/classifier/entries'

provideClassifier(engine)
