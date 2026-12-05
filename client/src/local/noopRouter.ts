export async function localApiDispatch<T>(): Promise<T> {
  throw new Error('Static PWA mode is not enabled in this build.');
}

export async function generateBrowserTaxCsv(): Promise<string> {
  throw new Error('Static PWA mode is not enabled in this build.');
}
