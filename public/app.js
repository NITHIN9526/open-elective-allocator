/* Open Elective Portal — Client-side interactivity */
document.addEventListener('DOMContentLoaded', () => {

  /* --- Mobile sidebar toggle --- */
  const toggle = document.querySelector('.sidebar-toggle');
  const sidebar = document.querySelector('.sidebar');
  const overlay = document.querySelector('.sidebar-overlay');
  if (toggle && sidebar) {
    toggle.addEventListener('click', () => {
      sidebar.classList.toggle('open');
      overlay?.classList.toggle('visible');
    });
    overlay?.addEventListener('click', () => {
      sidebar.classList.remove('open');
      overlay.classList.remove('visible');
    });
  }

  /* --- Animated stat counters --- */
  const counters = document.querySelectorAll('[data-count]');
  if (counters.length && 'IntersectionObserver' in window) {
    const observer = new IntersectionObserver(entries => {
      entries.forEach(entry => {
        if (!entry.isIntersecting) return;
        const el = entry.target;
        const target = parseInt(el.dataset.count, 10);
        if (isNaN(target) || el.dataset.animated) return;
        el.dataset.animated = '1';
        let current = 0;
        const duration = 600;
        const steps = Math.max(20, Math.ceil(duration / 16));
        const increment = target / steps;
        let frame = 0;
        const tick = () => {
          frame++;
          current = frame >= steps ? target : Math.round(increment * frame);
          el.textContent = current;
          if (frame < steps) requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
        observer.unobserve(el);
      });
    }, { threshold: 0.3 });
    counters.forEach(el => observer.observe(el));
  }

  /* --- Charts: show a column's details when it is pointed at, focused or tapped --- */
  document.querySelectorAll('[data-chart]').forEach(chart => {
    const readout = chart.querySelector('[data-chart-readout]');
    const columns = chart.querySelectorAll('[data-readout]');
    columns.forEach(column => {
      const show = () => {
        readout.textContent = column.dataset.readout;
        columns.forEach(other => other.classList.toggle('is-active', other === column));
      };
      ['pointerenter', 'focus', 'click'].forEach(type => column.addEventListener(type, show));
    });
  });

  /* --- Course demand: show the table for the chosen preference number --- */
  const demandView = document.querySelector('select[data-demand-view]');
  if (demandView) {
    const showDemand = () => document.querySelectorAll('[data-demand-table]').forEach(table => {
      table.hidden = table.dataset.demandTable !== demandView.value;
    });
    demandView.addEventListener('change', showDemand);
    showDemand();
  }

  /* --- Pie chart: seats of one course, split by department --- */
  document.querySelectorAll('[data-pie]').forEach(root => {
    const dataNode = root.querySelector('[data-pie-data]');
    const select = root.querySelector('[data-pie-select]');
    if (!dataNode || !select) return;
    const courses = JSON.parse(dataNode.textContent);
    const figure = root.querySelector('[data-pie-figure]');
    const title = root.querySelector('[data-pie-title]');
    const legend = root.querySelector('[data-pie-legend]');
    const NS = 'http://www.w3.org/2000/svg';
    const make = (name, attrs) => { const el = document.createElementNS(NS, name); Object.keys(attrs).forEach(k => el.setAttribute(k, attrs[k])); return el; };
    const point = (angle, r) => [120 + r * Math.sin(angle), 120 - r * Math.cos(angle)];
    const draw = () => {
      const course = courses[Number(select.value)] || courses[0];
      // Whole circle = capacity (or the seats taken, if somehow more than capacity); the rest is free
      const whole = Math.max(course.capacity, course.total, 1);
      const parts = course.slices.map(s => ({ label: s.code, name: s.name, count: s.count, color: s.color, tag: s.final ? 'Final' : 'Draft' }));
      if (course.left > 0) parts.push({ label: 'Free', name: 'Free seats', count: course.left, color: '#e3e8e4', tag: '' });
      const svg = make('svg', { viewBox: '0 0 240 240', width: '240', height: '240', focusable: 'false' });
      let start = 0;
      parts.forEach(part => {
        const share = part.count / whole;
        const end = start + share * 2 * Math.PI;
        const tip = part.name + ': ' + part.count + (part.tag ? ' (' + part.tag + ')' : '');
        let shape;
        if (share >= 0.9999) shape = make('circle', { cx: 120, cy: 120, r: 110, fill: part.color });
        else {
          const [x1, y1] = point(start, 110), [x2, y2] = point(end, 110);
          shape = make('path', { d: 'M120 120 L' + x1 + ' ' + y1 + ' A110 110 0 ' + (end - start > Math.PI ? 1 : 0) + ' 1 ' + x2 + ' ' + y2 + ' Z', fill: part.color });
        }
        shape.setAttribute('stroke', '#fff'); shape.setAttribute('stroke-width', '2');
        const titleEl = make('title', {}); titleEl.textContent = tip; shape.appendChild(titleEl);
        svg.appendChild(shape);
        if (share >= 0.07 && share < 0.9999) {
          const [tx, ty] = point((start + end) / 2, 72);
          const label = make('text', { x: tx, y: ty, 'text-anchor': 'middle', 'dominant-baseline': 'central', 'font-size': '15', 'font-weight': '700', fill: part.label === 'Free' || part.color === '#ffd166' ? '#39463e' : '#fff' });
          label.textContent = part.count; svg.appendChild(label);
        }
        start = end;
      });
      figure.replaceChildren(svg);
      title.textContent = course.name + ' — capacity ' + course.capacity + ', allotted ' + course.total + ', free ' + course.left;
      legend.replaceChildren(...parts.map(part => {
        const li = document.createElement('li');
        const swatch = document.createElement('span'); swatch.className = 'pie-swatch'; swatch.style.background = part.color;
        const text = document.createElement('span');
        const percent = Math.round(part.count / whole * 100);
        text.innerHTML = '';
        const strong = document.createElement('strong'); strong.textContent = part.label === 'Free' ? 'Free seats' : part.label;
        text.append(strong, ' — ' + part.count + (part.label === 'Free' ? ' seat' + (part.count === 1 ? '' : 's') : ' student' + (part.count === 1 ? '' : 's')) + ' (' + percent + '%)');
        if (part.tag) { const tag = document.createElement('small'); tag.textContent = ' ' + part.tag + ' · ' + part.name; text.append(tag); }
        li.append(swatch, text);
        return li;
      }));
    };
    select.addEventListener('change', draw);
    draw();
  });

  /* --- On phones each table row is shown as a card, so cells need their column name --- */
  document.querySelectorAll('.table-wrap table').forEach(table => {
    const labels = Array.from(table.querySelectorAll('thead tr:first-child th')).map(th => th.textContent.trim());
    if (!labels.length) return;
    table.querySelectorAll('tbody tr').forEach(row => {
      Array.from(row.cells).forEach((cell, index) => {
        cell.dataset.label = labels[index] || '';
        const longText = cell.textContent.replace(/\s+/g, ' ').trim().length > 18;
        if (longText || cell.querySelector('form, select, .btn')) cell.dataset.wide = '';
      });
    });
    table.classList.add('stacked');
  });

  /* --- Table search / filter --- */
  document.querySelectorAll('[data-search-target]').forEach(input => {
    const tableId = input.dataset.searchTarget;
    const table = document.getElementById(tableId);
    if (!table) return;
    const emptyMessage = document.querySelector(`[data-search-empty="${tableId}"]`);
    const tidy = text => text.toLowerCase().replace(/\s+/g, ' ').trim();
    const department = document.querySelector(`[data-department-filter="${tableId}"]`);
    const count = document.querySelector(`[data-search-count="${tableId}"]`);
    const status = document.querySelector(`[data-status-filter="${tableId}"]`);
    // Allotted-course dropdown (value "none" = not allocated)
    const courseFilter = document.querySelector(`[data-course-filter="${tableId}"]`);
    // "Preference" dropdown: only students who saved that preference, grouped by the course they chose
    const pref = document.querySelector(`[data-preference-filter="${tableId}"]`);
    const body = table.tBodies[0];
    Array.from(body.rows).forEach((row, i) => { row.dataset.order = i; });
    let prefColumn = false;
    // A table that already has one column per preference (admin Preferences) shows only the chosen one
    const prefCells = Array.from(table.querySelectorAll('[data-pref-col]'));
    const showPrefColumn = (number, rows) => {
      if (prefCells.length) { prefColumn = true; prefCells.forEach(cell => { cell.hidden = Boolean(number) && cell.dataset.prefCol !== number; }); return; }
      const at = Number(table.dataset.prefAfter || 2);
      if (!prefColumn) {
        const head = table.tHead.rows[0];
        const th = document.createElement('th'); th.className = 'pref-col'; th.textContent = 'Chosen course';
        head.insertBefore(th, head.cells[at] || null);
        rows.forEach(row => { const td = row.insertCell(Math.min(at, row.cells.length)); td.className = 'pref-col'; td.dataset.label = 'Chosen course'; td.dataset.wide = ''; });
        prefColumn = true;
      }
      table.querySelectorAll('.pref-col').forEach(cell => { cell.hidden = !number; });
      rows.forEach(row => { const td = row.querySelector('td.pref-col'); if (td) td.textContent = number ? (row.dataset['pref' + number] || '') : ''; });
    };
    // The chosen department is remembered, so it stays selected after a button reloads the page
    const memory = `department:${tableId}`;
    if (department) {
      try { department.value = sessionStorage.getItem(memory) || ''; } catch (error) { /* storage unavailable */ }
      if (department.selectedIndex < 0) department.value = '';
    }
    // A filter marked data-remember keeps its choice after the page reloads (e.g. after Save on the HOD allotment page)
    const statusMemory = `status:${tableId}`;
    if (status && status.hasAttribute('data-remember')) {
      try { status.value = sessionStorage.getItem(statusMemory) || ''; } catch (error) { /* storage unavailable */ }
      if (status.selectedIndex < 0) status.value = '';
      status.addEventListener('change', () => { try { sessionStorage.setItem(statusMemory, status.value); } catch (error) { /* storage unavailable */ } });
    }
    const filterRows = () => {
      const q = tidy(input.value);
      const code = department ? department.value : '';
      const prefs = status ? status.value : '';
      const number = pref ? pref.value : '';
      const chosenCourse = courseFilter ? courseFilter.value : '';
      const allRows = Array.from(body.rows);
      if (pref) {
        if (number || prefColumn) showPrefColumn(number, allRows);
        // Sorted by the chosen course, then in the original order; cleared = original order
        allRows.sort((a, b) => (number ? (a.dataset['pref' + number] || '\uffff').localeCompare(b.dataset['pref' + number] || '\uffff') : 0) || a.dataset.order - b.dataset.order)
          .forEach(row => body.appendChild(row));
      }
      let shown = 0;
      Array.from(body.rows).forEach(row => {
        // Rows with data-search are matched on those details only, not on button or status text
        const match = (!q || tidy(row.dataset.search ?? row.textContent).includes(q)) &&
          (!code || row.dataset.department === code) &&
          (!prefs || row.dataset.prefs === prefs) &&
          (!chosenCourse || row.dataset.course === chosenCourse) &&
          (!number || row.dataset['pref' + number]);
        row.style.display = match ? '' : 'none';
        if (match) shown++;
        // Serial numbers always run 1, 2, 3 down the rows on screen
        const serial = row.querySelector('[data-serial]');
        if (match && serial) serial.textContent = shown;
      });
      if (emptyMessage) emptyMessage.hidden = (!q && !code && !prefs && !number && !chosenCourse) || shown > 0;
      if (count) count.textContent = shown;
    };
    input.addEventListener('input', filterRows);
    if (status) status.addEventListener('change', filterRows);
    if (pref) pref.addEventListener('change', filterRows);
    if (courseFilter) courseFilter.addEventListener('change', filterRows);
    if (department) department.addEventListener('change', () => {
      try { sessionStorage.setItem(memory, department.value); } catch (error) { /* storage unavailable */ }
      filterRows();
    });
    filterRows();
  });

  /* --- HOD: one radio per student (Preference 1/2/3 or none), "set all" row, save together --- */
  const bulkForm = document.querySelector('[data-bulk-form]');
  if (bulkForm) {
    const radios = () => Array.from(document.querySelectorAll('input[type="radio"][name^="pick["]'));
    const shown = radio => radio.closest('tr').style.display !== 'none';
    const label = bulkForm.querySelector('[data-selected-count]');
    const saveButton = bulkForm.querySelector('[data-bulk-button]');
    const preview = document.querySelector('[data-preview]');
    const refresh = () => {
      const chosen = radios().filter(radio => radio.checked && !radio.defaultChecked); // only changes not saved yet
      label.textContent = chosen.length + ' chosen';
      saveButton.disabled = chosen.length === 0;
      if (!preview) return;
      const counts = {}; let none = 0;
      chosen.forEach(radio => { const id = radio.getAttribute('data-course'); if (id) counts[id] = (counts[id] || 0) + 1; else none++; });
      preview.hidden = chosen.length === 0;
      preview.querySelector('[data-preview-count]').textContent = chosen.length + ' chosen';
      preview.querySelectorAll('[data-preview-course]').forEach(row => {
        const n = counts[row.getAttribute('data-preview-course')] || 0;
        row.hidden = n === 0;
        row.querySelector('[data-preview-number]').textContent = n;
        row.classList.toggle('preview-over', n > Number(row.getAttribute('data-limit')));
      });
      const noneRow = preview.querySelector('[data-preview-none]');
      noneRow.hidden = none === 0; noneRow.querySelector('[data-preview-number]').textContent = none;
    };
    document.addEventListener('change', event => {
      const target = event.target;
      if (target.matches('[data-setall-scope]')) {
        document.querySelectorAll('[data-setall-scope]').forEach(other => { other.value = target.value; });
      } else if (target.matches('input[data-setall]')) {
        // Same choice in both "set all" rows (table and phone)
        document.querySelectorAll('input[data-setall]').forEach(other => { other.checked = other.value === target.value; });
        // "unselected": leave students who already have a radio ticked (saved or chosen) as they are
        const onlyEmpty = (target.closest('tr, fieldset').querySelector('[data-setall-scope]') || {}).value === 'unselected';
        const ticked = new Set(radios().filter(radio => radio.checked).map(radio => radio.name));
        radios().filter(shown).filter(radio => radio.value === target.value && !(onlyEmpty && ticked.has(radio.name))).forEach(radio => { radio.checked = true; });
        refresh();
      } else if (target.matches('input[name^="pick["]')) refresh();
    });
    bulkForm.querySelector('[data-clear]').addEventListener('click', () => {
      radios().forEach(radio => { radio.checked = radio.defaultChecked; });
      document.querySelectorAll('input[data-setall]').forEach(radio => { radio.checked = false; });
      refresh();
    });
    document.querySelectorAll('[data-search-target]').forEach(input => input.addEventListener('input', refresh));
    bulkForm.addEventListener('submit', event => {
      const n = radios().filter(radio => radio.checked && !radio.defaultChecked).length;
      if (!n) { event.preventDefault(); return; }
      if (!window.confirm('Save the chosen course for ' + n + ' student' + (n === 1 ? '' : 's') + '?')) { event.preventDefault(); return; }
      // Students whose choice is already saved are not sent again
      radios().filter(radio => radio.checked && radio.defaultChecked).forEach(radio => { radio.disabled = true; });
    });
    window.addEventListener('pageshow', () => { radios().forEach(radio => { radio.disabled = false; }); refresh(); });
    refresh();
  }

  document.querySelectorAll('[data-final-form]').forEach(form => form.addEventListener('submit', event => {
    if (!window.confirm(form.getAttribute('data-confirm'))) event.preventDefault();
  }));

  /* --- HOD allotment page: change a student's course, save the changed ones --- */
  const allotmentForm = document.querySelector('[data-allotment-form]');
  if (allotmentForm) {
    const selects = () => Array.from(document.querySelectorAll('select[data-original]'));
    const changed = () => selects().filter(select => select.value !== select.dataset.original);
    const count = allotmentForm.querySelector('[data-changed-count]');
    const save = allotmentForm.querySelector('[data-bulk-button]');
    const refresh = () => { const n = changed().length; count.textContent = n + ' changed'; save.disabled = n === 0; selects().forEach(select => select.classList.toggle('is-changed', select.value !== select.dataset.original)); };
    document.addEventListener('change', event => { if (event.target.matches('select[data-original]')) refresh(); });
    allotmentForm.addEventListener('submit', event => {
      const n = changed().length;
      if (!n) { event.preventDefault(); return; }
      if (!window.confirm('Save the new course for ' + n + ' student' + (n === 1 ? '' : 's') + '?')) { event.preventDefault(); return; }
      selects().filter(select => select.value === select.dataset.original).forEach(select => { select.disabled = true; });
    });
    window.addEventListener('pageshow', () => { selects().forEach(select => { select.disabled = false; }); refresh(); });
    refresh();
  }

  /* --- Some staff permissions apply to HODs only --- */
  const roleSelect = document.querySelector('select[name="role"]');
  const hodBoxes = document.querySelectorAll('input[data-hod-only]');
  if (roleSelect && hodBoxes.length) {
    const syncRole = () => hodBoxes.forEach(box => {
      box.disabled = roleSelect.value === 'TUTOR';
      if (box.disabled) box.checked = false;
    });
    roleSelect.addEventListener('change', syncRole);
    syncRole();
  }

  /* --- A course picked in one preference box cannot be picked in another --- */
  const preferenceBoxes = Array.from(document.querySelectorAll('select[data-preference]'));
  const syncPreferences = () => {
    preferenceBoxes.forEach(box => {
      const takenElsewhere = preferenceBoxes.filter(other => other !== box).map(other => other.value);
      Array.from(box.options).forEach(option => {
        option.disabled = option.value !== '' && option.value !== box.value && takenElsewhere.includes(option.value);
      });
    });
  };
  preferenceBoxes.forEach(box => box.addEventListener('change', syncPreferences));
  syncPreferences();

  /* --- Let people check what they typed in password boxes --- */
  document.querySelectorAll('input[type="password"]').forEach(input => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'password-toggle';
    button.textContent = 'Show password';
    button.setAttribute('aria-pressed', 'false');
    button.addEventListener('click', () => {
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      button.textContent = show ? 'Hide password' : 'Show password';
      button.setAttribute('aria-pressed', String(show));
    });
    input.insertAdjacentElement('afterend', button);
  });

  /* --- Auto-dismiss success messages after a few seconds --- */
  document.querySelectorAll('.alert.success:not(.keep)').forEach(el => {
    setTimeout(() => {
      el.style.transition = 'opacity .4s ease, max-height .4s ease';
      el.style.opacity = '0';
      el.style.maxHeight = '0';
      el.style.overflow = 'hidden';
      el.style.padding = '0';
      el.style.margin = '0';
    }, 8000);
  });

});
