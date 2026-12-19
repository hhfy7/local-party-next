import { create } from 'zustand'

// This page only. Browser chrome can obscure the video without changing
// the controls attribute or sending an event to the page.
export const useControlsBelow = create<boolean>(() => false)
