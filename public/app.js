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

  /* --- On phones each table row is shown as a card, so cells need their column name --- */
  document.querySelectorAll('.table-wrap table').forEach(table => {
    const labels = Array.from(table.querySelectorAll('thead th')).map(th => th.textContent.trim());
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
    // The chosen department is remembered, so it stays selected after a button reloads the page
    const memory = `department:${tableId}`;
    if (department) {
      try { department.value = sessionStorage.getItem(memory) || ''; } catch (error) { /* storage unavailable */ }
      if (department.selectedIndex < 0) department.value = '';
    }
    const filterRows = () => {
      const q = tidy(input.value);
      const code = department ? department.value : '';
      const prefs = status ? status.value : '';
      let shown = 0;
      table.querySelectorAll('tbody tr').forEach(row => {
        // Rows with data-search are matched on those details only, not on button or status text
        const match = (!q || tidy(row.dataset.search ?? row.textContent).includes(q)) &&
          (!code || row.dataset.department === code) &&
          (!prefs || row.dataset.prefs === prefs);
        row.style.display = match ? '' : 'none';
        if (match) shown++;
        // Serial numbers always run 1, 2, 3 down the rows on screen
        const serial = row.querySelector('[data-serial]');
        if (match && serial) serial.textContent = shown;
      });
      if (emptyMessage) emptyMessage.hidden = (!q && !code && !prefs) || shown > 0;
      if (count) count.textContent = shown;
    };
    input.addEventListener('input', filterRows);
    if (status) status.addEventListener('change', filterRows);
    if (department) department.addEventListener('change', () => {
      try { sessionStorage.setItem(memory, department.value); } catch (error) { /* storage unavailable */ }
      filterRows();
    });
    filterRows();
  });

  /* --- HOD: tick students, pick a course (or 1st preference) and save --- */
  const bulkForm = document.querySelector('[data-bulk-form]');
  if (bulkForm) {
    const boxes = () => Array.from(document.querySelectorAll('input[data-select-row]'));
    const shown = box => box.closest('tr').style.display !== 'none';
    const selectAll = document.querySelector('input[data-select-all]');
    const courseSelect = bulkForm.querySelector('[data-course-select]');
    const label = bulkForm.querySelector('[data-selected-count]');
    const refresh = () => {
      const picked = boxes().filter(box => box.checked && shown(box)).length;
      const visible = boxes().filter(shown);
      label.textContent = picked + ' selected';
      // Preview: how many of the ticked students have each course as their 1st preference
      const preview = document.querySelector('[data-preview]');
      if (preview) {
        const counts = {}; let none = 0;
        boxes().filter(box => box.checked && shown(box)).forEach(box => {
          const id = box.getAttribute('data-first');
          if (id) counts[id] = (counts[id] || 0) + 1; else none++;
        });
        preview.hidden = picked === 0;
        preview.querySelector('[data-preview-count]').textContent = picked + ' selected';
        preview.querySelectorAll('[data-preview-course]').forEach(row => {
          const n = counts[row.getAttribute('data-preview-course')] || 0;
          row.hidden = n === 0;
          row.querySelector('[data-preview-number]').textContent = n;
          row.classList.toggle('preview-over', n > Number(row.getAttribute('data-limit')));
        });
        const noneRow = preview.querySelector('[data-preview-none]');
        noneRow.hidden = none === 0; noneRow.querySelector('[data-preview-number]').textContent = none;
      }
      bulkForm.querySelectorAll('[data-bulk-button]').forEach(button => {
        button.disabled = picked === 0 || (button.hasAttribute('data-needs-course') && !courseSelect.value);
      });
      if (selectAll) {
        selectAll.checked = visible.length > 0 && visible.every(box => box.checked);
        selectAll.indeterminate = !selectAll.checked && visible.some(box => box.checked);
      }
    };
    if (selectAll) selectAll.addEventListener('change', () => {
      boxes().filter(shown).forEach(box => { box.checked = selectAll.checked; });
      refresh();
    });
    document.addEventListener('change', event => { if (event.target.matches('input[data-select-row]')) refresh(); });
    courseSelect.addEventListener('change', refresh);
    // Searching changes which rows are shown
    document.querySelectorAll('[data-search-target]').forEach(input => input.addEventListener('input', refresh));
    bulkForm.addEventListener('submit', event => {
      const picked = boxes().filter(box => box.checked && shown(box));
      if (!picked.length) { event.preventDefault(); return; }
      const many = picked.length + ' selected student' + (picked.length === 1 ? '' : 's');
      const firstPreference = courseSelect.value === '__first';
      const text = firstPreference
        ? 'Give ' + many + ' their first preference as their course?'
        : (courseSelect.value === '__none'
          ? 'Remove the allocated course from ' + many + '?'
          : 'Allocate ' + many + ' to "' + courseSelect.options[courseSelect.selectedIndex].text.replace(/ \(\d+\/\d+\).*$/, '') + '"?');
      if (!window.confirm(text)) { event.preventDefault(); return; }
      // Rows hidden by a search are not sent
      boxes().filter(box => !shown(box)).forEach(box => { box.disabled = true; });
    });
    window.addEventListener('pageshow', refresh);
    refresh();
  }

  /* --- HOD: one radio per preference column, set for everyone at once or changed per student --- */
  const prefForm = document.querySelector('[data-pref-form]');
  if (prefForm) {
    const radios = () => Array.from(document.querySelectorAll('input[data-pref-radio]'));
    const rowShown = input => input.closest('tr').style.display !== 'none';
    const scope = document.querySelector('[data-pref-scope]');
    const count = prefForm.querySelector('[data-pref-count]');
    const button = prefForm.querySelector('[data-pref-button]');
    const students = () => {
      const byName = {};
      radios().filter(rowShown).forEach(r => { (byName[r.name] ||= []).push(r); });
      return Object.values(byName);
    };
    const preview = document.querySelector('[data-pref-preview]');
    const updatePreview = chosen => {
      if (!preview) return;
      const picks = {}; // courseId -> { added: n, names: [] }
      radios().filter(r => r.checked && rowShown(r)).forEach(r => {
        const entry = picks[r.getAttribute('data-course')] ||= { added: 0, names: [] };
        entry.names.push(r.getAttribute('data-name'));
        if (!r.hasAttribute('data-already')) entry.added++; // students already in the course take no new seat
      });
      preview.hidden = chosen === 0;
      preview.querySelector('[data-pref-preview-count]').textContent = chosen + ' chosen';
      preview.querySelectorAll('[data-pref-course]').forEach(row => {
        const entry = picks[row.getAttribute('data-pref-course')];
        row.hidden = !entry;
        if (!entry) return;
        const used = Number(row.getAttribute('data-used')), capacity = Number(row.getAttribute('data-capacity'));
        row.querySelector('[data-pref-new]').textContent = entry.names.length;
        row.querySelector('[data-pref-after]').textContent = (used + entry.added) + ' / ' + capacity;
        row.querySelector('[data-pref-names]').textContent = entry.names.join(', ');
        row.classList.toggle('preview-over', entry.added > Number(row.getAttribute('data-limit')));
      });
    };
    const refresh = () => {
      const chosen = students().filter(group => group.some(r => r.checked)).length;
      count.textContent = chosen + ' chosen';
      button.disabled = chosen === 0;
      updatePreview(chosen);
    };
    document.querySelectorAll('input[data-pref-bulk]').forEach(bulk => bulk.addEventListener('change', () => {
      const onlyEmpty = scope.value === 'unselected';
      students().forEach(group => {
        if (onlyEmpty && group.some(r => r.checked)) return;
        const match = group.find(r => r.value === bulk.value);
        if (match) match.checked = true; // students without that preference are left as they are
      });
      refresh();
    }));
    document.addEventListener('change', event => { if (event.target.matches('input[data-pref-radio]')) refresh(); });
    document.querySelectorAll('[data-search-target]').forEach(input => input.addEventListener('input', refresh));
    prefForm.addEventListener('submit', event => {
      const picked = students().filter(group => group.some(r => r.checked)).length;
      if (!picked) { event.preventDefault(); return; }
      if (!window.confirm('Allocate ' + picked + ' student' + (picked === 1 ? '' : 's') + ' to the course of the preference chosen for each?')) { event.preventDefault(); return; }
      // Rows hidden by a search are not sent
      radios().filter(r => !rowShown(r)).forEach(r => { r.disabled = true; });
    });
    window.addEventListener('pageshow', refresh);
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
