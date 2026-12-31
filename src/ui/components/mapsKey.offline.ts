/** Stand-in for the offline build: no key is read, kept or used. */
export const hasBuiltInKey = (): boolean => false;
export const getMapsKey = (): string => '';
export const switchGoogle = (_on: boolean): void => {};
