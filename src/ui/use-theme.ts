import { createContext, createElement, use, type ReactNode } from 'react';
import { useColorScheme } from 'react-native';

import { palettes, type Palette } from './theme';

export interface Theme {
  dark: boolean;
  colors: Palette;
}

/** Forces the dark palette for a subtree (the run screen, unless the user lets it follow the system). */
const ForceDarkContext = createContext(false);

export function ForceDark({ value, children }: { value: boolean; children: ReactNode }) {
  return createElement(ForceDarkContext, { value }, children);
}

/** Current palette. The Appearance setting is applied app-wide with Appearance.setColorScheme. */
export function useTheme(forceDark = false): Theme {
  const scheme = useColorScheme();
  const forced = use(ForceDarkContext);
  const dark = forceDark || forced || scheme === 'dark';
  return { dark, colors: palettes[dark ? 'dark' : 'light'] };
}
