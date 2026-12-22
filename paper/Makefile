OUTPUT = ../packages/website/public/paper.pdf
SOURCES = $(wildcard *.tex *.bib *.cls *.bst fonts/*)

# A fixed date makes two builds of the same source identical.
export SOURCE_DATE_EPOCH = 1797897600

$(OUTPUT): $(SOURCES)
	latexmk -pdf -interaction=nonstopmode -halt-on-error -outdir=build paper.tex
	cp build/paper.pdf $@

clean:
	rm -rf build

.PHONY: clean
