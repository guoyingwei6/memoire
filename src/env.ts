import { defineEnvVars } from '@sveltejs/kit/env';

export const variables = defineEnvVars({
  MOIRE_NOTES_PASSWORD: {
    schema: (value) => value
  }
});
