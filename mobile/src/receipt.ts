export function receiptPayload(value: string) {
  if (/^data:image\/(png|jpeg|webp);base64,[a-zA-Z0-9+/]+={0,2}$/.test(value) && value.length <= 48000) {
    return {receiptImage:value};
  }
  if (/^(https?:\/\/|\/(?!\/))\S+$/i.test(value) && value.length <= 2048) return {receiptImageUrl:value};
  return null;
}
