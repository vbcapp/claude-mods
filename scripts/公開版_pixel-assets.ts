// 公開版：這裡原本是 LimeZu「Modern Interiors」像素素材轉成的向量資料。
// 那套素材是付費授權、不可散布，所以公開版留空；只影響「沒有原生圖片元件時」的備援畫面。
// 你若自己買了素材，設定 LIMEZU_DIR 後執行 tools/build_pixel_assets.py 就會重新產生這個檔案（並請標註 Art: LimeZu）。
export const CELL = { w: 48, h: 88 }
export const OUTFITS: number[] = []
export const HAIRS = [0]
export type Runs = { p: string[]; r: number[] }
export const LAYERS: Record<string, { front?: Runs }> = {}
export const FURN: Record<string, { w: number; h: number; svg: string }> = {}
