<script lang="ts">
  import type { PageData } from './$types';
  import ContentPage from '#lib/components/blog/ContentPage.svelte';

  let { data }: { data: PageData } = $props();
</script>

{#key data.record.route}
  <ContentPage {...data} />
{/key}
