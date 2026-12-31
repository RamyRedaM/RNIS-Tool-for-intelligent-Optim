import type React from 'react';

/** Stand-in used by the offline build, so the downloadable file contains no Google Maps loader at all. */
export type GoogleMapTypeId = 'hybrid' | 'roadmap' | 'satellite' | 'terrain';
export const googleMapsBuild = false;
export const canUseGoogleMaps = (): boolean => false;
export const GoogleSitesMap: React.FC<Record<string, unknown>> = () => null;
