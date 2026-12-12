import styles from './app.module.css'

export function mount(root: HTMLElement): void {
  root.className = String(styles.app)
  root.textContent = 'next-datadog'
}

const app = document.querySelector<HTMLElement>('#app')
if (app) mount(app)
