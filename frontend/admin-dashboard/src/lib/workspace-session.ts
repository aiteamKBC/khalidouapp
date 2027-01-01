// Tab-only task logins never populate the dashboard or employee credential store.
const key = "khaliduo.task-workspace";
export function setTaskSession(value?: string) {
  if (value) sessionStorage.setItem(key, value);
  else sessionStorage.removeItem(key);
}
export function taskSession() {
  return sessionStorage.getItem(key);
}
