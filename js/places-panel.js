import { el } from './dom.js';
import { formatCoordinates } from './format.js';
import { mapPlace, placeLabels } from './saved-places.js';

const button = (text, onClick, props = {}) => el('button', { type: 'button', text, onClick, ...props });

// Keep this dialog inside its own desktop window. Other apps remain usable.
export function placesPanel(root, surface, places, { visit, refresh, signal }) {
  const byId = id => root.getElementById(id);
  const rail = byId('rail');
  const layers = byId('layers-toggle');
  const home = button('Home', () => { if (places.home) visit(mapPlace(places.home)); });
  const manage = button('Saved places', () => show(), { 'aria-haspopup': 'dialog' });
  const tools = el('div', { class: 'places-tools' }, manage, home);
  layers.before(tools);
  tools.append(layers);
  rail.classList.add('has-places');

  const status = el('p', { class: 'places-status', role: 'status' });
  const reload = button('Reload places', () => run(places.reload()));
  tools.after(status, reload);
  const heading = el('h2', { id: 'saved-title', text: 'Saved places' });
  const close = button('Close', () => hide());
  const filter = el('input', { type: 'search', 'aria-label': 'Filter saved places', placeholder: 'Find a saved place' });
  const insideStatus = el('p', { class: 'places-status', role: 'status' });
  const insideReload = button('Reload places', () => run(places.reload()));
  const list = el('div', { class: 'saved-list' });
  const dialog = el('dialog', { id: 'saved-dialog', 'aria-labelledby': 'saved-title' },
    el('div', { class: 'saved-heading' }, heading, close),
    el('p', { text: 'Shared with Weather. Visiting a place leaves Home unchanged. Hidden places stay saved.' }),
    filter, insideStatus, insideReload, list);
  surface.append(dialog);

  let previousFocus;
  let pendingRemoval;
  const panelSize = new ResizeObserver(() => {
    surface.style.setProperty('--places-rail-height', rail.offsetHeight + 'px');
  });
  panelSize.observe(rail);
  signal.addEventListener('abort', () => panelSize.disconnect(), { once: true });

  function show(place) {
    previousFocus = root.activeElement;
    pendingRemoval = null;
    filter.value = place?.name ?? '';
    renderList();
    dialog.show();
    // Scope keyboard navigation to the map window while its dialog is open.
    for (const child of surface.children) if (child !== dialog) child.inert = true;
    close.focus();
  }

  function hide() {
    dialog.close();
    for (const child of surface.children) if (child !== dialog) child.inert = false;
    (previousFocus?.isConnected ? previousFocus : manage).focus({ preventScroll: true });
  }

  dialog.addEventListener('keydown', event => {
    if (event.key === 'Escape') {
      event.stopPropagation();
      event.preventDefault();
      hide();
    }
  });
  filter.addEventListener('input', () => { pendingRemoval = null; renderList(); });

  function row(point, saved, index, name) {
    const active = saved && saved.id === places.value.homeId;
    const hidden = saved && places.hidden(saved);
    const disabled = places.needsReload || places.busy;
    const caption = [point.detail, formatCoordinates(point.lat, point.lng)].filter(Boolean).join(' · ');
    const item = el('li', { class: 'saved-row' },
      el('strong', { text: point.name }),
      active || hidden ? el('span', { class: 'saved-badge', text: active ? 'Home' : 'Hidden' }) : null,
      el('p', { class: 'place-detail', text: caption }));
    const actions = el('div', { class: 'saved-actions' });
    const visitButton = button('Visit', () => { hide(); visit(point); }, { 'aria-label': 'Visit ' + name });
    const action = (label, kind) => button(label, () => run(places.change(kind, saved ?? point), index), {
      'aria-label': label + ' ' + name, disabled,
    });
    if (!saved) {
      actions.append(visitButton, action('Save to account', 'save'));
    } else if (pendingRemoval === saved.id) {
      const cancel = button('Cancel', () => {
        pendingRemoval = null;
        renderList();
        focusRow(index);
      });
      item.append(el('p', { text: `Remove ${name} from both weather apps?${active ? ' This also clears Home.' : ''}` }));
      actions.append(cancel, button('Remove place', () => {
        pendingRemoval = null;
        run(places.change('remove', saved), index);
      }, { disabled }));
    } else {
      actions.append(visitButton);
      if (!hidden) actions.append(action(active ? 'Clear Home' : 'Set as Home', 'home'));
      if (!active) actions.append(action(hidden ? 'Show' : 'Hide', hidden ? 'show' : 'hide'));
      actions.append(button('Remove', () => {
        pendingRemoval = saved.id;
        renderList();
        focusRow(index);
      }, { disabled, 'aria-label': 'Remove ' + name }));
    }
    item.append(actions);
    return item;
  }

  function focusRow(index) {
    const rows = list.querySelectorAll('.saved-row');
    (rows[Math.min(index, rows.length - 1)]?.querySelector('button') ?? filter).focus();
  }

  function renderList() {
    const query = filter.value.trim().toLowerCase();
    const matches = p => [p.name, p.detail].join(' ').toLowerCase().includes(query);
    const account = places.value.places.map(mapPlace);
    const local = places.legacy.filter(point => !places.match(point));
    const labels = placeLabels([...account, ...local]);
    const rows = [], older = [];
    account.forEach((point, i) => {
      if (matches(point)) rows.push(row(point, places.value.places[i], rows.length, labels[i]));
    });
    local.forEach((point, i) => {
      if (matches(point)) older.push(row(point, null, rows.length + older.length, labels[account.length + i]));
    });
    list.replaceChildren(rows.length ? el('ul', {}, ...rows) : el('p', {
      text: query ? 'No matching saved places.' : 'Choose Save beside a search result or on a point forecast.',
    }));
    if (older.length) {
      list.append(el('h3', { text: 'Only in this browser' }),
        el('p', { text: 'Older bookmarks are kept here. Choose which places to copy to your account.' }),
        el('ul', {}, ...older));
    }
  }

  function render() {
    home.disabled = !places.home;
    home.title = places.home ? 'Visit ' + places.home.name : 'Choose a home in Saved places';
    manage.textContent = `Saved places (${places.value.places.length})`;
    const legacy = !places.value.places.length && places.legacy.length;
    const message = places.message || (legacy ? 'Open Saved places to review older browser bookmarks.' : '');
    for (const node of [status, insideStatus]) {
      node.textContent = message;
      node.hidden = !message;
    }
    reload.hidden = !places.needsReload;
    for (const node of [reload, insideReload]) node.disabled = places.busy;
    if (dialog.open) renderList();
    refresh();
  }

  async function run(operation, index) {
    pendingRemoval = null;
    render();
    await operation;
    if (signal.aborted) return;
    render();
    if (dialog.open) {
      if (places.needsReload) insideReload.focus();
      else if (index != null) focusRow(index);
    }
  }

  render();
  return {
    clearConfirmation() {
      if (!places.busy && !places.needsReload && places.message) {
        places.message = '';
        render();
      }
    },
    saveOrManage(point) {
      const saved = places.match(point);
      if (saved || places.needsReload) show(saved);
      else if (!places.busy) run(places.change('save', point));
    },
    updateButton(node, point, compact = false, label = point.name) {
      const saved = places.match(point);
      node.disabled = places.busy;
      node.textContent = places.needsReload ? 'Review places' : saved ?
        (places.hidden(saved) ? 'Hidden' : 'Saved') + (compact ? '' : ' · Manage') :
        (compact ? 'Save' : 'Save place');
      if (compact) node.setAttribute('aria-label', places.needsReload ? 'Review places' : (saved ? 'Manage ' : 'Save ') + label);
    },
  };
}
