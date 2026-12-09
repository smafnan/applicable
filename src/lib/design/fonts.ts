/**
 * Catalogue of fonts a CV design may use. All are self-hosted (@fontsource)
 * so previews and PDFs look identical everywhere and no request leaves the app.
 *
 * `docx` is the family written into Word exports: a font that is installed on
 * virtually every machine and parses cleanly in applicant tracking systems.
 */

export const FONT_IDS = [
  // sans-serif
  "inter",
  "source-sans-3",
  "open-sans",
  "roboto",
  "lato",
  "montserrat",
  "poppins",
  "raleway",
  "work-sans",
  "ibm-plex-sans",
  "carlito", // metric-compatible with Calibri
  "arimo", // metric-compatible with Arial / Helvetica
  // serif
  "merriweather",
  "lora",
  "playfair-display",
  "eb-garamond",
  "source-serif-4",
  "libre-baskerville",
  "tinos", // metric-compatible with Times New Roman
  // monospace
  "ibm-plex-mono",
] as const;

export type FontId = (typeof FONT_IDS)[number];

export interface FontDef {
  id: FontId;
  label: string;
  category: "sans" | "serif" | "mono";
  /** CSS font-family value (first family is the @fontsource family name). */
  css: string;
  /** Family used in DOCX exports. */
  docx: string;
  /** What it resembles — helps map a sample CV's font onto the catalogue. */
  resembles: string;
}

const SANS_FALLBACK = `"Helvetica Neue", Helvetica, Arial, sans-serif`;
const SERIF_FALLBACK = `Georgia, "Times New Roman", Times, serif`;
const MONO_FALLBACK = `"SFMono-Regular", Menlo, Consolas, monospace`;

export const FONTS: Record<FontId, FontDef> = {
  inter: { id: "inter", label: "Inter", category: "sans", css: `"Inter Variable", ${SANS_FALLBACK}`, docx: "Arial", resembles: "Inter, SF Pro, Helvetica Neue, Segoe UI, system UI fonts" },
  "source-sans-3": { id: "source-sans-3", label: "Source Sans", category: "sans", css: `"Source Sans 3 Variable", ${SANS_FALLBACK}`, docx: "Calibri", resembles: "Source Sans, Myriad, Frutiger" },
  "open-sans": { id: "open-sans", label: "Open Sans", category: "sans", css: `"Open Sans Variable", ${SANS_FALLBACK}`, docx: "Verdana", resembles: "Open Sans, Verdana, Tahoma, Noto Sans" },
  roboto: { id: "roboto", label: "Roboto", category: "sans", css: `"Roboto Variable", ${SANS_FALLBACK}`, docx: "Arial", resembles: "Roboto, Google Sans" },
  lato: { id: "lato", label: "Lato", category: "sans", css: `"Lato", ${SANS_FALLBACK}`, docx: "Calibri", resembles: "Lato, Gill Sans, Trebuchet" },
  montserrat: { id: "montserrat", label: "Montserrat", category: "sans", css: `"Montserrat Variable", ${SANS_FALLBACK}`, docx: "Century Gothic", resembles: "Montserrat, Gotham, Proxima Nova, Century Gothic, Avenir" },
  poppins: { id: "poppins", label: "Poppins", category: "sans", css: `"Poppins", ${SANS_FALLBACK}`, docx: "Century Gothic", resembles: "Poppins, Futura, geometric sans" },
  raleway: { id: "raleway", label: "Raleway", category: "sans", css: `"Raleway Variable", ${SANS_FALLBACK}`, docx: "Century Gothic", resembles: "Raleway, thin elegant geometric sans" },
  "work-sans": { id: "work-sans", label: "Work Sans", category: "sans", css: `"Work Sans Variable", ${SANS_FALLBACK}`, docx: "Arial", resembles: "Work Sans, Franklin Gothic, grotesque sans" },
  "ibm-plex-sans": { id: "ibm-plex-sans", label: "IBM Plex Sans", category: "sans", css: `"IBM Plex Sans", ${SANS_FALLBACK}`, docx: "Arial", resembles: "IBM Plex Sans, technical sans" },
  carlito: { id: "carlito", label: "Carlito (Calibri-style)", category: "sans", css: `"Carlito", Calibri, ${SANS_FALLBACK}`, docx: "Calibri", resembles: "Calibri, Candara, Corbel" },
  arimo: { id: "arimo", label: "Arimo (Arial-style)", category: "sans", css: `"Arimo", Arial, ${SANS_FALLBACK}`, docx: "Arial", resembles: "Arial, Helvetica, Liberation Sans" },
  merriweather: { id: "merriweather", label: "Merriweather", category: "serif", css: `"Merriweather Variable", ${SERIF_FALLBACK}`, docx: "Georgia", resembles: "Merriweather, Georgia, sturdy screen serif" },
  lora: { id: "lora", label: "Lora", category: "serif", css: `"Lora Variable", ${SERIF_FALLBACK}`, docx: "Georgia", resembles: "Lora, Georgia, calligraphic serif" },
  "playfair-display": { id: "playfair-display", label: "Playfair Display", category: "serif", css: `"Playfair Display Variable", ${SERIF_FALLBACK}`, docx: "Georgia", resembles: "Playfair, Didot, Bodoni, high-contrast display serif" },
  "eb-garamond": { id: "eb-garamond", label: "EB Garamond", category: "serif", css: `"EB Garamond Variable", Garamond, ${SERIF_FALLBACK}`, docx: "Garamond", resembles: "Garamond, Cormorant, classic book serif" },
  "source-serif-4": { id: "source-serif-4", label: "Source Serif", category: "serif", css: `"Source Serif 4 Variable", ${SERIF_FALLBACK}`, docx: "Cambria", resembles: "Source Serif, Cambria, Charter" },
  "libre-baskerville": { id: "libre-baskerville", label: "Libre Baskerville", category: "serif", css: `"Libre Baskerville", Baskerville, ${SERIF_FALLBACK}`, docx: "Book Antiqua", resembles: "Baskerville, Palatino, Book Antiqua" },
  tinos: { id: "tinos", label: "Tinos (Times-style)", category: "serif", css: `"Tinos", "Times New Roman", ${SERIF_FALLBACK}`, docx: "Times New Roman", resembles: "Times New Roman, Liberation Serif, CMU/LaTeX serif" },
  "ibm-plex-mono": { id: "ibm-plex-mono", label: "IBM Plex Mono", category: "mono", css: `"IBM Plex Mono", ${MONO_FALLBACK}`, docx: "Consolas", resembles: "monospace, Courier, Consolas, code fonts" },
};

/**
 * Width metrics: the advance width of each printable ASCII character, " "
 * (U+0020) to "~" (U+007E) in that order, in thousandths of an em, rounded
 * up, at weight 400 with normal kerning, as CV text is set. They size the
 * contact items in a narrow sidebar (src/lib/design/text-width.ts).
 *
 * How they were measured: once, in Chromium (Playwright) on the app's own
 * pages under `next dev`, so the fonts are the self-hosted files the CV
 * uses. For each font, document.fonts.load() was called for its family with
 * every character to measure, then `await document.fonts.ready`; each
 * character was then set alone in a <span> (white-space: pre) at font-size
 * 1000px with the font's `css` stack, and its getBoundingClientRect().width
 * divided by 1000. The files are self-hosted, so the widths do not depend on
 * the machine. Set as whole words, kerning makes most lines narrower than
 * the sum of their letters; the pairs that widen a line are in FONT_KERNING.
 * Measure both again when a font file is updated or a font is added.
 */
export const FONT_WIDTHS: Record<FontId, string> = {
  inter: "282 288 466 634 642 982 645 300 365 365 501 662 289 460 289 361 631 407 610 618 646 594 621 566 619 621 289 302 662 662 662 512 966 690 655 731 722 602 591 747 744 269 571 672 566 904 754 765 639 765 644 642 646 745 690 986 683 679 629 365 361 365 472 457 323 562 613 572 613 584 371 614 592 243 243 549 243 876 591 600 613 613 377 528 328 592 563 819 546 563 553 427 333 427 662",
  "source-sans-3": "200 289 426 497 497 824 609 249 303 303 418 497 249 311 249 350 497 497 497 497 497 497 497 497 497 497 249 249 497 497 497 425 847 543 588 571 615 527 494 617 652 263 479 579 486 727 647 664 566 664 569 534 536 645 515 786 513 476 539 303 350 303 497 500 542 504 553 456 555 496 292 504 544 246 247 495 255 829 547 542 555 555 347 419 338 544 467 719 446 467 425 303 241 303 497",
  "open-sans": "260 265 399 646 572 827 729 220 295 295 551 572 259 322 263 367 572 572 572 572 572 572 572 572 572 572 263 263 572 572 572 432 897 633 646 630 726 556 517 728 738 280 269 613 522 900 753 778 602 778 618 549 551 730 597 924 578 560 573 328 367 328 572 438 278 556 612 480 612 562 337 543 614 253 253 526 253 926 614 602 612 612 409 477 357 614 500 775 524 501 469 375 550 375 572",
  roboto: "249 258 321 616 563 733 623 175 343 349 431 568 197 277 264 413 563 563 563 563 563 563 563 563 563 563 243 212 509 549 523 473 898 653 624 651 657 569 553 682 714 272 552 628 539 874 714 688 631 688 617 594 597 649 637 888 627 601 600 266 411 266 418 452 310 544 562 524 564 531 348 562 551 244 240 507 244 877 553 571 562 569 339 517 328 552 485 752 497 474 497 339 245 339 681",
  lato: "194 344 398 581 581 787 704 231 301 301 401 581 213 348 213 374 581 581 581 581 581 581 581 581 581 581 253 253 581 581 581 399 823 681 648 686 754 582 567 735 757 308 445 682 515 921 757 799 612 799 645 531 591 731 681 1020 644 630 625 301 376 301 581 395 308 508 560 468 560 525 338 512 557 257 255 525 257 822 557 557 553 560 404 435 374 557 513 767 505 513 463 301 301 301 581",
  montserrat: "262 260 373 696 615 829 669 202 329 329 386 575 212 382 212 335 662 361 568 564 661 566 609 589 638 609 212 212 575 575 575 567 1033 717 754 709 826 669 633 773 813 302 501 711 589 955 813 839 718 839 723 615 574 792 698 1111 656 635 651 318 335 318 576 500 600 590 678 563 678 604 339 685 676 269 274 598 269 1061 676 627 678 678 401 488 406 672 542 879 534 542 511 334 294 334 575",
  poppins: "267 298 292 840 622 759 739 159 454 454 486 683 198 551 210 476 628 320 575 589 629 628 635 546 631 630 213 264 555 723 539 524 1013 674 613 772 707 513 504 778 692 246 530 599 432 861 703 786 579 788 608 587 541 675 676 976 621 584 541 423 658 423 629 733 257 676 676 607 676 620 329 676 640 246 248 515 246 1030 640 640 676 676 373 522 364 640 561 820 479 563 455 462 291 462 519",
  raleway: "255 252 292 680 619 714 667 197 269 268 321 415 225 422 189 604 612 428 521 534 546 545 603 535 593 586 188 205 508 438 508 476 837 676 666 686 715 609 589 716 738 248 481 643 583 877 772 751 622 749 653 607 610 755 679 1046 632 651 629 258 568 258 539 511 222 545 617 549 622 587 330 618 583 218 225 530 272 919 583 595 617 617 351 483 335 594 533 813 504 542 492 259 231 259 511",
  "work-sans": "341 272 403 639 622 856 623 234 350 350 572 604 266 510 266 437 622 390 583 583 611 582 608 561 616 617 296 296 604 604 604 542 958 660 653 686 721 638 610 724 734 296 566 656 598 854 734 748 610 748 665 641 604 708 648 961 601 572 630 348 437 348 560 539 500 566 627 560 627 577 393 532 619 266 266 567 306 953 619 600 627 627 408 527 419 617 520 836 533 516 534 351 243 351 540",
  "ibm-plex-sans": "236 284 419 713 598 927 694 242 335 335 450 600 272 399 272 383 600 600 600 600 600 600 600 600 600 600 292 292 600 600 600 477 891 641 653 621 671 583 559 695 707 400 510 634 501 812 707 708 606 708 640 581 572 678 609 891 613 593 580 317 383 317 600 565 600 534 580 503 580 549 324 528 568 250 250 527 272 873 568 560 580 580 367 487 351 568 492 768 507 499 464 343 314 343 600",
  carlito: "227 326 401 499 507 715 683 221 304 304 499 499 250 307 253 387 507 507 507 507 507 507 507 507 507 507 268 268 499 499 499 464 895 579 544 534 616 489 460 631 624 252 319 520 421 855 646 663 517 673 543 460 488 642 568 890 520 488 469 307 387 307 499 499 292 480 526 423 526 498 306 471 526 230 240 455 230 799 526 528 526 526 349 392 335 526 452 715 434 453 396 315 461 315 499",
  arimo: "278 278 355 557 557 890 667 191 334 334 390 584 278 334 278 278 557 557 557 557 557 557 557 557 557 557 278 278 584 584 584 557 1016 667 667 723 723 667 611 778 723 278 500 667 557 834 723 778 667 778 723 667 611 723 667 944 667 667 611 278 278 278 470 557 334 557 557 500 557 557 278 557 557 223 223 500 223 834 557 557 557 557 334 500 278 557 500 723 500 500 500 334 260 334 584",
  merriweather: "238 289 496 712 661 1036 760 303 431 431 645 670 255 581 255 392 646 454 595 573 617 585 605 571 596 606 258 258 670 670 670 482 1021 706 670 655 753 635 616 725 805 374 374 719 622 991 774 723 641 723 699 595 696 741 665 997 718 644 647 436 432 433 666 501 417 537 599 506 603 522 380 606 663 325 325 634 310 994 664 584 614 591 451 491 391 630 569 845 595 583 545 513 423 513 611",
  lora: "263 266 346 830 529 870 695 208 305 305 520 530 253 489 246 690 621 364 537 557 542 545 578 461 562 578 250 263 530 530 530 474 796 626 622 699 745 622 548 761 780 335 373 683 578 918 762 794 606 796 628 567 640 752 653 995 649 634 610 359 690 359 823 729 252 516 582 532 598 542 338 553 599 281 261 537 272 894 607 585 597 576 433 463 387 597 505 801 530 528 511 334 231 334 530",
  "playfair-display": "249 262 298 637 523 742 837 189 294 294 492 587 261 499 252 372 600 370 479 451 494 415 517 406 520 509 266 285 608 647 608 459 878 630 623 688 723 609 569 703 757 339 326 655 588 871 706 741 585 741 648 540 621 682 630 905 634 591 594 296 372 296 536 591 283 498 563 486 581 506 332 528 588 293 267 550 286 888 597 548 581 563 445 447 354 581 489 770 519 504 476 304 222 304 649",
  "eb-garamond": "200 250 330 468 441 650 756 200 315 315 340 590 230 274 230 399 480 480 480 480 480 480 480 480 480 480 248 228 560 566 560 376 749 692 587 710 754 564 512 729 810 340 340 681 584 901 792 763 552 763 713 465 670 738 672 916 707 578 603 331 399 331 500 500 200 399 515 407 506 390 318 435 515 245 226 469 240 778 528 495 519 522 334 323 314 527 438 685 430 438 377 376 260 376 500",
  "source-serif-4": "237 289 381 525 518 932 728 182 362 362 458 534 302 320 302 341 529 529 529 529 529 529 529 529 529 529 302 302 534 534 534 414 834 712 653 662 739 638 612 723 814 376 381 710 618 935 768 738 621 738 690 544 632 758 709 1005 672 667 586 335 341 335 534 514 400 541 619 520 614 533 369 557 641 329 303 594 329 955 643 579 622 601 456 465 359 628 579 836 569 586 490 359 290 359 534",
  "libre-baskerville": "287 308 367 666 622 671 878 215 332 332 516 550 273 463 265 460 714 446 616 616 585 568 643 502 606 643 285 311 581 620 581 399 1029 772 767 802 884 726 670 870 925 415 394 779 727 1090 902 946 687 948 788 645 803 861 784 1176 818 733 770 371 460 371 480 722 275 554 654 536 675 573 412 599 688 341 304 616 325 1073 689 654 679 653 477 454 378 670 610 852 609 639 557 335 290 335 553",
  tinos: "250 334 409 500 500 834 778 181 334 334 500 564 250 334 250 278 500 500 500 500 500 500 500 500 500 500 278 278 564 564 564 444 921 723 667 667 723 611 557 723 723 334 390 723 611 890 723 723 557 723 667 557 611 723 723 944 723 723 611 334 278 334 470 500 334 444 500 444 500 444 334 500 500 278 278 500 278 778 500 500 500 500 334 390 278 500 500 723 500 500 444 480 201 480 542",
  "ibm-plex-mono": "600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600 600",
};

/**
 * Letter pairs each font sets further apart than its two letters alone
 * (positive kerning), as the pair followed by the extra width in thousandths
 * of an em, rounded up: "ww50" in Merriweather is a "ww" 0.05em wider than
 * two "w". Most pairs are set closer, which needs no entry. Only pairs of
 * small letters, digits and . @ _ - / + are listed (what web and email
 * addresses are made of), and only those that widen by 0.01em or more.
 * With them, none of 1,257 made-up addresses (names, email providers,
 * LinkedIn and GitHub links) was set more than 0.05% wider than its
 * estimate in any font, which the sizing leaves room for.
 *
 * How they were measured: in Chromium on the same pages and fonts as
 * FONT_WIDTHS, on a canvas (font-kerning normal, 1000px, the font's `css`
 * stack, weight 400), as measureText(a + b) - measureText(a) - measureText(b)
 * for every pair of printable ASCII characters.
 */
export const FONT_KERNING: Record<FontId, string> = {
  inter: "0t15 1t15 7720 9t15 _b34 _h34 _i34 _j97 _k34 _l34 _m34 _n34 _p34 _r34 dt15 fw15 lt15 rb16 rf16 rh16 rj16 rk16 rl16 rm16 rn16 rp16 rr16 rt16 rv16 rx16 ry16 tv20 tw15 ty20 vf15 vt15 xf20 xt20 yf15 yt15",
  "source-sans-3": ".j27 /i26 /j26 e-10 fv13 g/48 gj38 gy16 k.13 rv26 rw19 ry26 s-10 t/11",
  "open-sans": "",
  roboto: "rt25",
  lato: "",
  montserrat: "+c10 +d10 +e10 +g10 +o10 +q10 +t10 -c10 -d10 -e10 -g10 -o10 -q10 -t10 ./103 .210 .310 .810 ._10 .a10 .j10 /130 /715 0t10 2.10 2/10 2_30 4+10 4-10 4.20 4/28 4810 4@10 4_20 4a29 4c13 4d13 4e13 4g13 4o13 4q13 6.10 6/10 7110 8.10 9t10 _.10 _/133 _235 _328 _510 _910 _j106 _s10 _x38 _y20 _z31 b+10 b-10 c.20 e+10 e-10 f015 f153 f218 f325 f515 f615 f745 f815 f931 fv10 fw10 k.10 k216 k310 k910 k_65 o+10 o-10 p+10 p-10 qj24 r722 rt15 rv15 rw15 t.10 t_35 v715 v930 w715 w930 x/10 x_38 y715 y930 z_25",
  poppins: "",
  raleway: "gj23 jj22 qj72",
  "work-sans": ".g20 _g30 _j140 _y70 g_40",
  "ibm-plex-sans": "-c10 -d10 -e10 -o10 -q10 .z15 _g20 _j50 _p10 _x20 _z10 a.10 a/20 a_10 b-10 c/10 e-10 fv10 fy10 g.13 g/20 g_50 gj11 k_10 l.10 l_15 o-10 p-10 rv10 ry10 t_10 x_20 z.15 z_10",
  carlito: ".g11 g/36",
  arimo: "",
  merriweather: "0c15 0d14 0e20 0o16 0q14 0v16 0w19 0y11 4a16 4e11 6a18 6c20 6d19 6e23 6o20 6q19 8a17 8c10 8d11 8e14 8q10 9v21 9w25 9y16 __31 b018 b615 ba11 bc25 bd24 be28 bo25 bq24 cw12 ec15 ed15 ee19 eo15 eq15 f716 fb55 ff12 fh29 fi17 fk29 fl31 fm15 fn15 fp18 fr12 ft11 fv25 fw28 fx26 fy20 g917 gf15 gi13 gm19 gn18 gp22 gr11 gv27 gw28 gx27 gy23 kx27 o018 o412 o616 oa15 oc27 od26 oe30 oo27 oq26 p018 p615 pa11 pc25 pd24 pe28 po25 pq24 qe14 qj11 r914 rv22 rw25 ry16 sa19 tf13 tm11 tn11 tp17 tv12 tw15 tx21 v014 v933 vm11 vn11 vp22 vt13 vu17 vv41 vw43 vx14 vy37 w020 w939 wi12 wm18 wn18 wp30 wr12 wt20 wu24 wv47 ww50 wx21 wy43 xf14 xm15 xn14 xp17 xv13 xw16 xx30 y925 yp15 yv35 yw37 yy30 za24 zp13 zw12 zx17",
  lora: "-v27 /i11 fb59 ff10 fh59 fj55 fk63 fl27 ft12 fv20 fw17 fy12 gb24 gf39 gh24 gi24 gj63 gk24 gl24 gv11 gw10 gy20 it16 jt16 qg23 qj100 qp31 ry17 tt10 tv17 tw17 tx12 vt17 vv22 vw27 vx15 wv27 ww27 wx17 yy17",
  "playfair-display": "tj35",
  "eb-garamond": "fb70 gj25",
  "source-serif-4": "-c10 -d10 -e10 -o10 -q10 .j31 b-10 e-20 g/11 gj27 gy10 o-10 p-10 q.10 qj42 qy20 rt20 rv15 rw15 ry15 t_10 tv10 tw10 vt10 vv10 vw10 vy10 wt10 wv10 ww10 wy10 yt10 yv10 yw10 yy10",
  "libre-baskerville": "fj25 gj99 jj49 qj160",
  tinos: "",
  "ibm-plex-mono": "",
};

export const FONT_LIST: FontDef[] = FONT_IDS.map((id) => FONTS[id]);

export function fontCss(id: FontId | string): string {
  return (FONTS as Record<string, FontDef>)[id]?.css ?? FONTS.inter.css;
}

export function isFontId(v: unknown): v is FontId {
  return typeof v === "string" && (FONT_IDS as readonly string[]).includes(v);
}
