import type { Mood } from '../api';

/**
 * The service carries one mood field, and only these values exist for it.
 * Atmosphere and physical seating are shown as two separate choices in the UI,
 * but they resolve to the same query parameter, so one applies at a time.
 */
export const ATMOSPHERE: Mood[] = ['quiet', 'family', 'friends'];
export const SEATING: Mood[] = ['window'];

export const atmosphereKey = (mood: Mood) => 'atmosphere.' + mood;
export const seatingKey = (mood: Mood) => 'place.' + mood;
