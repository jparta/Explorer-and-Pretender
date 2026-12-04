// Reads a value from a mounted Secret file (D37). Errors name the file, never the value.
export async function readSecretFile(path: string): Promise<string> {
  const file = Bun.file(path);
  if (!(await file.exists())) throw new Error(`Secret file missing: ${path}`);
  const value = (await file.text()).trim();
  if (!value) throw new Error(`Secret file empty: ${path}`);
  return value;
}
