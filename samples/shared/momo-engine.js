/* ==========================================================================
   MOMO METHOD ENGINE — Smooth Scroll, Parallax, Clip-Wipes & Interactions
   Uses Lenis + GSAP ScrollTrigger when available, with native/IO fallbacks.
   ========================================================================== */

(() => {
  const preloader = document.querySelector(".momo-preloader");
  window.addEventListener("load", () => {
    setTimeout(() => {
      if (preloader) preloader.classList.add("is-done");
    }, 520);
  });

  // 1. Scroll progress bar & header state
  const progressBar = document.querySelector(".momo-progress");
  const header = document.querySelector(".momo-header");
  const updateChrome = () => {
    const scrollY = window.scrollY || window.pageYOffset;
    const maxScroll = document.documentElement.scrollHeight - window.innerHeight;
    if (progressBar && maxScroll > 0) {
      progressBar.style.transform = `scaleX(${Math.min(1, scrollY / maxScroll)})`;
    }
    if (header) {
      header.classList.toggle("is-scrolled", scrollY > 40);
    }
  };
  window.addEventListener("scroll", updateChrome, { passive: true });
  updateChrome();

  // 2. Lenis Smooth Scroll (if loaded via CDN)
  let lenis = null;
  if (typeof window.Lenis === "function") {
    lenis = new window.Lenis({
      duration: 1.2,
      easing: (t) => Math.min(1, 1.001 - Math.pow(2, -10 * t)),
      smoothWheel: true,
    });
    const raf = (time) => {
      lenis.raf(time);
      requestAnimationFrame(raf);
    };
    requestAnimationFrame(raf);
  }

  // Smooth anchor links
  document.querySelectorAll('a[href^="#"]').forEach((anchor) => {
    anchor.addEventListener("click", (e) => {
      const targetId = anchor.getAttribute("href");
      if (!targetId || targetId === "#") return;
      const targetEl = document.querySelector(targetId);
      if (!targetEl) return;
      e.preventDefault();
      if (lenis) {
        lenis.scrollTo(targetEl, { offset: -70 });
      } else {
        targetEl.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    });
  });

  // 3. IntersectionObserver for reveal & clip-path wipe
  const revealEls = document.querySelectorAll("[data-reveal], [data-clip]");
  if ("IntersectionObserver" in window) {
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add("is-visible");
            io.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.12, rootMargin: "0px 0px -40px 0px" }
    );
    revealEls.forEach((el) => io.observe(el));
  } else {
    revealEls.forEach((el) => el.classList.add("is-visible"));
  }

  // 4. Lightweight Scroll-Linked Parallax (GSAP ScrollTrigger or rAF fallback)
  const parallaxEls = document.querySelectorAll("[data-parallax]");
  if (window.gsap && window.ScrollTrigger) {
    window.gsap.registerPlugin(window.ScrollTrigger);
    parallaxEls.forEach((el) => {
      const speed = parseFloat(el.getAttribute("data-parallax") || "12");
      window.gsap.to(el, {
        yPercent: speed,
        ease: "none",
        scrollTrigger: {
          trigger: el.parentElement,
          start: "top bottom",
          end: "bottom top",
          scrub: true,
        },
      });
    });
  } else if (parallaxEls.length) {
    const runParallax = () => {
      const vh = window.innerHeight;
      parallaxEls.forEach((el) => {
        const rect = el.parentElement.getBoundingClientRect();
        const ratio = (vh - rect.top) / (vh + rect.height);
        const clamped = Math.max(0, Math.min(1, ratio));
        const speed = parseFloat(el.getAttribute("data-parallax") || "10");
        const offset = (clamped - 0.5) * speed * 1.4;
        el.style.transform = `translateY(${offset}%) scale(1.06)`;
      });
    };
    window.addEventListener("scroll", runParallax, { passive: true });
    runParallax();
  }

  // 5. Hairline Ledger Accordion
  document.querySelectorAll(".momo-ledger__btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      const item = btn.closest(".momo-ledger__item");
      const panel = item.querySelector(".momo-ledger__panel");
      const isOpen = item.classList.contains("is-open");

      document.querySelectorAll(".momo-ledger__item.is-open").forEach((openItem) => {
        openItem.classList.remove("is-open");
        openItem.querySelector(".momo-ledger__panel").style.maxHeight = null;
      });

      if (!isOpen) {
        item.classList.add("is-open");
        panel.style.maxHeight = panel.scrollHeight + "px";
      }
    });
  });

  // 6. Collection Card Detail Modal
  const modal = document.querySelector(".momo-modal");
  if (modal) {
    const modalImg = modal.querySelector(".momo-modal__img img");
    const modalTitle = modal.querySelector(".momo-modal__title");
    const modalMeta = modal.querySelector(".momo-modal__meta");
    const modalDesc = modal.querySelector(".momo-modal__desc");
    const closeBtn = modal.querySelector(".momo-modal__close");

    document.querySelectorAll(".momo-card").forEach((card) => {
      card.addEventListener("click", () => {
        const img = card.querySelector("img");
        const title = card.querySelector(".momo-card__title");
        const meta = card.querySelector(".momo-card__meta");
        const detail = card.getAttribute("data-detail") || card.querySelector(".momo-card__desc")?.textContent || "";

        if (modalImg && img) modalImg.src = img.src;
        if (modalTitle && title) modalTitle.textContent = title.textContent;
        if (modalMeta && meta) modalMeta.textContent = meta.textContent;
        if (modalDesc) modalDesc.textContent = detail;
        modal.classList.add("is-open");
      });
    });

    const closeModal = () => modal.classList.remove("is-open");
    if (closeBtn) closeBtn.addEventListener("click", closeModal);
    modal.addEventListener("click", (e) => {
      if (e.target === modal) closeModal();
    });
    window.addEventListener("keydown", (e) => {
      if (e.key === "Escape") closeModal();
    });
  }

  // 7. Interactive Inquiry Form
  const form = document.querySelector(".momo-form");
  if (form) {
    const status = form.querySelector(".momo-form__status");
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const nameInput = form.querySelector('input[type="text"]');
      const guest = nameInput && nameInput.value.trim() ? nameInput.value.trim() : "Guest";
      if (status) {
        status.textContent = `Thank you, ${guest}. Your inquiry has been logged — our studio will respond within 24 hours.`;
      }
      form.reset();
    });
  }

  // 8. Kinetic Pinned Scroll Stage (Casa Momo floating depth choreography)
  const stage = document.querySelector(".momo-stage");
  if (stage) {
    const word = stage.querySelector(".momo-stage__word");
    const orb = stage.querySelector(".momo-stage__orb");
    const floats = Array.from(stage.querySelectorAll(".momo-stage__float"));
    let pointerX = 0;
    let pointerY = 0;

    window.addEventListener(
      "pointermove",
      (e) => {
        pointerX = (e.clientX / window.innerWidth - 0.5) * 2;
        pointerY = (e.clientY / window.innerHeight - 0.5) * 2;
      },
      { passive: true }
    );

    const updateStage = () => {
      const rect = stage.getBoundingClientRect();
      const scrollable = stage.offsetHeight - window.innerHeight;
      const raw = scrollable > 0 ? -rect.top / scrollable : 0;
      const p = Math.max(0, Math.min(1, raw));

      if (word) {
        const shiftX = (0.5 - p) * 26;
        const tilt = (0.5 - p) * -6;
        const scale = 0.94 + Math.sin(p * Math.PI) * 0.1;
        word.style.transform = `translate3d(${shiftX}%, 0, 0) rotate(${tilt}deg) scale(${scale})`;
      }

      if (orb) {
        const orbScale = 0.85 + Math.sin(p * Math.PI) * 0.45;
        orb.style.transform = `translate3d(-50%, ${p * 18}px, 0) scale(${orbScale})`;
      }

      floats.forEach((el) => {
        const depth = parseFloat(el.getAttribute("data-depth") || "60");
        const rot = parseFloat(el.getAttribute("data-rot") || "6");
        const y = (0.5 - p) * depth * 1.8 + pointerY * (depth * 0.12);
        const x = pointerX * (depth * 0.14);
        const r = (p - 0.5) * rot;
        el.style.transform = `translate3d(${x}px, ${y}px, 0) rotate(${r}deg)`;
      });
    };

    window.addEventListener("scroll", updateStage, { passive: true });
    window.addEventListener("resize", updateStage, { passive: true });
    updateStage();
  }
})();
