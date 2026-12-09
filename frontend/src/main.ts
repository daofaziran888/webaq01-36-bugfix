import { createApp } from 'vue'

import App from './App.vue'
import { startRouter } from './router'
import './styles/global.css'

startRouter()
createApp(App).mount('#app')
