# Beer liking table from the data4consumerscience package data. No modelling.
#
#   Rscript --vanilla likinglab/extract_d4cs.R <raw_dir> <processed_dir>
args <- commandArgs(trailingOnly = TRUE)
e <- new.env(); load(file.path(args[1], "beerliking.rda"), envir = e)
dir.create(args[2], recursive = TRUE, showWarnings = FALSE)
write.csv(e$beerliking, file.path(args[2], "beerliking.csv"), row.names = FALSE)
cat("beerliking rows:", nrow(e$beerliking), "\n")
