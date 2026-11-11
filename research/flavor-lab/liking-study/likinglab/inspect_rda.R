# Lists every object in the .rda/.RData files given as arguments: class, dim, column names (first 14).
args <- commandArgs(trailingOnly = TRUE)
for (f in args) {
  e <- new.env()
  nm <- load(f, envir = e)
  for (n in nm) {
    o <- get(n, envir = e)
    cat(sprintf("\n== %s :: %s  class=%s", basename(f), n, paste(class(o), collapse = "/")))
    if (is.data.frame(o) || is.matrix(o)) {
      cat(sprintf("  dim=%s\n   cols: %s\n", paste(dim(o), collapse = "x"), paste(head(colnames(o), 14), collapse = ", ")))
    } else if (is.list(o)) {
      cat(sprintf("  list of %d: %s\n", length(o), paste(head(names(o), 10), collapse = ", ")))
      for (k in names(o)) { x <- o[[k]]; if (is.data.frame(x) || is.matrix(x)) cat(sprintf("     $%s dim=%s cols: %s\n", k, paste(dim(x), collapse = "x"), paste(head(colnames(x), 10), collapse = ", "))) }
    } else cat("\n")
  }
}
