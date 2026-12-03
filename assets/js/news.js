/* News listing: category filter, search and "Show more".
   The full list is already in the HTML (good for search engines); this only enhances it. */
(() => {
  const grid = document.getElementById('newsGrid');
  if (!grid) return;

  const PAGE_SIZE = 12;
  const cards = [...grid.querySelectorAll('.news-card')];
  const controls = document.getElementById('newsControls');
  const search = document.getElementById('newsSearch');
  const moreButton = document.getElementById('newsMore');
  const noMatch = document.getElementById('newsNoMatch');
  const chips = controls ? [...controls.querySelectorAll('.news-chip')] : [];

  let category = 'all';
  let query = '';
  let visibleLimit = PAGE_SIZE;

  function matches(card) {
    const inCategory = category === 'all' || card.dataset.category === category;
    const inSearch = !query || (card.dataset.search || '').includes(query);
    return inCategory && inSearch;
  }

  function render() {
    const matching = cards.filter(matches);
    cards.forEach(card => { card.hidden = true; });
    matching.slice(0, visibleLimit).forEach(card => { card.hidden = false; });
    if (moreButton) moreButton.hidden = matching.length <= visibleLimit;
    if (noMatch) noMatch.hidden = matching.length > 0;
  }

  function setCategory(next, updateHash) {
    category = next;
    visibleLimit = PAGE_SIZE;
    chips.forEach(chip => {
      const active = chip.dataset.filter === category;
      chip.classList.toggle('is-active', active);
      chip.setAttribute('aria-pressed', String(active));
    });
    if (updateHash) {
      const hash = category === 'all' ? '' : `#${encodeURIComponent(category.toLowerCase().replace(/\s+/g, '-'))}`;
      history.replaceState(null, '', `${location.pathname}${location.search}${hash}`);
    }
    render();
  }

  if (controls) controls.hidden = false;

  chips.forEach(chip => chip.addEventListener('click', () => setCategory(chip.dataset.filter, true)));
  if (search) {
    search.addEventListener('input', () => {
      query = search.value.trim().toLowerCase();
      visibleLimit = PAGE_SIZE;
      render();
    });
  }
  if (moreButton) {
    moreButton.addEventListener('click', () => {
      visibleLimit += PAGE_SIZE;
      render();
    });
  }

  // Deep link such as /news.html#publication
  const wanted = decodeURIComponent(location.hash.slice(1)).replace(/-/g, ' ').toLowerCase();
  const fromHash = chips.find(chip => chip.dataset.filter.toLowerCase() === wanted);
  setCategory(fromHash ? fromHash.dataset.filter : 'all', false);
})();