const STORAGE_KEY = 'gbpranktracker_user_name';
export const DEFAULT_USER_NAME = 'Local User';
export const USER_NAME_CHANGED = 'user-name-changed';

export function loadUserName(): string {
    return localStorage.getItem(STORAGE_KEY)?.trim() || DEFAULT_USER_NAME;
}

export function saveUserName(name: string): void {
    localStorage.setItem(STORAGE_KEY, name);
    window.dispatchEvent(new Event(USER_NAME_CHANGED));
}
