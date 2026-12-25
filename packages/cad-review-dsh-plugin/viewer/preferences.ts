/** Browser storage is optional in embedded views and may run out of space. */
export const acuiPreferences = {
  get(key: string) {
    try {
      return localStorage.getItem(key)
    } catch {
      return null
    }
  },
  set(key: string, value: string) {
    try {
      localStorage.setItem(key, value)
    } catch {
      // A view preference must never prevent reviewing a drawing.
    }
  }
}
