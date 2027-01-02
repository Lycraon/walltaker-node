/*!
 * Material Design Icons by Pictogrammers / Austin Andrews, version 7.4.47.
 * Icon artwork licensed under Apache-2.0:
 * https://www.apache.org/licenses/LICENSE-2.0
 * https://github.com/Templarian/MaterialDesign-JS
 */
import { addCollection, setCustomIconLoader } from 'iconify-icon';
import { mdiDogService, mdiDogSide } from '@mdi/js';

// Bundle only the artwork used by trusted templates. No runtime icon API is
// needed, including when these elements arrive through Turbo or profile frames.
addCollection({
  prefix: 'mdi',
  width: 24,
  height: 24,
  icons: {
    'dog-service': { body: `<path d="${mdiDogService}"/>` },
    'dog-side': { body: `<path d="${mdiDogSide}"/>` },
  },
});

// New MDI names must be registered above rather than fetched from an API.
setCustomIconLoader(() => null, 'mdi');
