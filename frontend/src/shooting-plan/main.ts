import '@/styles/styles.css'
import '@/styles/shooting-plan.css'

import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'

document.body.classList.add('shooting-page')

const app = createApp(App)

app.use(createPinia())
app.mount('#app')
