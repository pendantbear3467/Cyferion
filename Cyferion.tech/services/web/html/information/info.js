(function () {
  function slugify(text) {
    return String(text)
      .toLowerCase()
      .replace(/[^a-z0-9\s-]/g, '')
      .trim()
      .replace(/\s+/g, '-')
      .replace(/-+/g, '-');
  }

  function buildToc() {
    var content = document.querySelector('.info-content');
    var toc = document.querySelector('[data-toc]');
    if (!content || !toc) return;

    var headings = content.querySelectorAll('h2, h3');
    if (!headings.length) return;

    var used = {};
    var nav = document.createElement('nav');

    headings.forEach(function (heading) {
      var level = heading.tagName.toLowerCase();
      var base = heading.id || slugify(heading.textContent || 'section');
      var id = base;
      var i = 2;
      while (used[id] || document.getElementById(id)) {
        id = base + '-' + i;
        i += 1;
      }
      used[id] = true;
      heading.id = id;

      var link = document.createElement('a');
      link.href = '#' + id;
      link.textContent = heading.textContent || id;
      link.setAttribute('data-depth', level === 'h3' ? '3' : '2');
      nav.appendChild(link);
    });

    toc.appendChild(nav);

    var observer = new IntersectionObserver(
      function (entries) {
        entries.forEach(function (entry) {
          var id = entry.target.id;
          var link = nav.querySelector('a[href="#' + id + '"]');
          if (!link) return;
          if (entry.isIntersecting) {
            nav.querySelectorAll('a.active').forEach(function (el) {
              el.classList.remove('active');
            });
            link.classList.add('active');
          }
        });
      },
      { rootMargin: '-35% 0px -55% 0px', threshold: 0.01 }
    );

    headings.forEach(function (heading) {
      observer.observe(heading);
    });
  }

  document.addEventListener('DOMContentLoaded', buildToc);
})();
