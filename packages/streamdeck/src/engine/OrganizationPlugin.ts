import * as Plugin from '@systemcontrol/core/contract/Plugin.ts';
import * as Preset from '@systemcontrol/core/contract/Preset.ts';
import { Effect, Schema } from 'effect';

/** The id of the folder tile: dropped, the Studio makes the folder's page with it. */
export const folderPreset = 'organization.folder';

const key = (
  id: string,
  options: { readonly title: string; readonly description: string; readonly icon: string },
  action: string,
) =>
  Preset.make(id, {
    ...options,
    surface: 'key',
    tile: () => ({
      label: options.title,
      icon: options.icon,
      tap: { action, input: {} },
    }),
  });

const Page = Schema.Struct({
  page: Schema.String.annotate({ title: 'Page', description: 'The page it opens.' }),
});

/**
 * How the deck is organised, as tiles to drop on it: folders, links to a
 * page, and the keys that move between pages. They use the deck plugin's
 * navigation actions.
 */
export const plugin = Plugin.make('organization', {
  title: 'Organization',
  description: 'Folders and the keys that move between pages.',
  icon: 'folder-tree',
  presets: [
    Preset.make(folderPreset, {
      title: 'Folder',
      description: 'A new page, opened by this key; its first key goes back.',
      icon: 'folder',
      surface: 'key',
      config: Page,
      tile: ({ page }) => ({ icon: 'folder', tap: { action: 'deck.open-page', input: { page } } }),
    }),
    Preset.make('organization.open-page', {
      title: 'Go to page',
      description: 'Shows a page you pick.',
      icon: 'file-symlink',
      surface: 'key',
      config: Page,
      tile: ({ page }) => ({
        icon: 'file-symlink',
        tap: { action: 'deck.open-page', input: { page } },
      }),
    }),
    key(
      'organization.back',
      { title: 'Back', description: 'Returns to the page before.', icon: 'arrow-left' },
      'deck.back',
    ),
    key(
      'organization.home',
      { title: 'Home', description: 'Returns to the home page.', icon: 'house' },
      'deck.home',
    ),
    key(
      'organization.previous-page',
      { title: 'Previous page', description: 'The previous page, round.', icon: 'chevron-left' },
      'deck.previous-page',
    ),
    key(
      'organization.next-page',
      { title: 'Next page', description: 'The next page, round.', icon: 'chevron-right' },
      'deck.next-page',
    ),
  ],
});

export const layer = plugin.toLayer(Effect.succeed({}));
