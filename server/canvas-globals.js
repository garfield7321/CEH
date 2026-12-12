// pdf.js 必須與我們使用同一份 canvas 實作，否則繪製文字時 Path2D 型別不符
import { DOMMatrix, ImageData, Path2D } from '@napi-rs/canvas';
Object.assign(globalThis, { DOMMatrix, ImageData, Path2D });
