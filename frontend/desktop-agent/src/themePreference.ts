export function initialThemePreference(
  storage: Pick<Storage, "getItem">,
): "light" | "dark" {
  try {
    return storage.getItem("khaliduo-theme") === "dark" ? "dark" : "light";
  } catch {
    return "light";
  }
}
