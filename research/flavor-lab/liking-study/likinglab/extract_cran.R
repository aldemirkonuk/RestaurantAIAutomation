# Turn the CRAN package datasets into tidy CSVs. No modelling happens here.
#
#   Rscript --vanilla likinglab/extract_cran.R <raw_cran_dir> <processed_dir>
#
# Every output has the same three shapes:
#   ratings.csv : person, item, liking [, condition]      one tasting by one consumer
#   items.csv   : item, <feature columns>                  measured before the consumer tastes
#   persons.csv : person, <covariate columns>              known before the consumer tastes
# Anything a consumer reported AFTER tasting (their own sweetness score, their own
# CATA ticks) is written to a separate posttaste.csv and never used as a predictor
# of that same consumer's liking.

args <- commandArgs(trailingOnly = TRUE)
raw <- args[1]; out <- args[2]
w <- function(df, ds, name) {
  d <- file.path(out, ds); dir.create(d, recursive = TRUE, showWarnings = FALSE)
  write.csv(df, file.path(d, name), row.names = FALSE)
}
long <- function(m, pname = "person", iname = "item") {
  # m: items in rows, persons in columns
  data.frame(person = rep(colnames(m), each = nrow(m)),
             item = rep(rownames(m), times = ncol(m)),
             liking = as.vector(as.matrix(m)), stringsAsFactors = FALSE)
}

# --- cocktail (SensoMineR): 16 fruit-juice blends x 100 consumers ------------------
e <- new.env(); load(file.path(raw, "SensoMineR/SensoMineR/data/cocktail.rda"), envir = e)
h <- e$hedo.cocktail; colnames(h) <- paste0("c", colnames(h)); rownames(h) <- paste0("k", rownames(h))
w(long(h), "cocktail", "ratings.csv")
it <- cbind(item = paste0("k", rownames(e$compo.cocktail)),
            setNames(e$compo.cocktail, paste0("compo_", colnames(e$compo.cocktail))),
            setNames(e$senso.cocktail, paste0("senso_", colnames(e$senso.cocktail))))
w(it, "cocktail", "items.csv")

# --- chocolates (SensoMineR): 6 chocolates x 222 consumers -------------------------
e <- new.env(); load(file.path(raw, "SensoMineR/SensoMineR/data/chocolates.rda"), envir = e)
w(long(e$hedochoc), "chocolate", "ratings.csv")
s <- e$sensochoc
desc <- setdiff(colnames(s), c("Panelist", "Session", "Form", "Rank", "Product"))
it <- aggregate(s[, desc], by = list(item = s$Product), FUN = mean)
colnames(it)[-1] <- paste0("senso_", colnames(it)[-1])
w(it, "chocolate", "items.csv")

# --- carrots (lmerTest): 12 carrots x 103 consumers, with consumer covariates ------
e <- new.env(); load(file.path(raw, "lmerTest/lmerTest/data/carrots.rda"), envir = e)
cr <- e$carrots
w(data.frame(person = paste0("c", cr$Consumer), item = as.character(cr$Product), liking = cr$Preference), "carrot", "ratings.csv")
it <- unique(data.frame(item = as.character(cr$Product), senso_sens1 = cr$sens1, senso_sens2 = cr$sens2))
w(it, "carrot", "items.csv")
num <- function(x) as.numeric(as.character(x))
pe <- unique(data.frame(person = paste0("c", cr$Consumer), frequency = num(cr$Frequency), gender = num(cr$Gender),
                        age = num(cr$Age), homesize = num(cr$Homesize), work = num(cr$Work), income = num(cr$Income)))
w(pe, "carrot", "persons.csv")
w(data.frame(person = paste0("c", cr$Consumer), item = as.character(cr$Product),
             own_sweetness = cr$Sweetness, own_bitter = cr$Bitter, own_crisp = cr$Crisp), "carrot", "posttaste.csv")

# --- ham (lmerTest): 4 hams x 81 consumers x 2 origin labels (one true, one false) --
e <- new.env(); load(file.path(raw, "lmerTest/lmerTest/data/ham.rda"), envir = e)
hm <- e$ham
w(data.frame(person = paste0("c", hm$Consumer), item = paste0("ham", hm$Product), liking = hm$Informed.liking,
             condition = paste0("label", hm$Information)), "ham", "ratings.csv")
w(unique(data.frame(person = paste0("c", hm$Consumer), gender = num(hm$Gender), age = num(hm$Age))), "ham", "persons.csv")

# --- apples (ClustVarLV): 12 apple varieties x 60 consumers ------------------------
e <- new.env(); load(file.path(raw, "ClustVarLV/ClustVarLV/data/apples_sh.rda"), envir = e)
pr <- e$apples_sh$pref; colnames(pr) <- paste0("c", seq_len(ncol(pr)))
if (is.null(rownames(pr))) rownames(pr) <- paste0("a", seq_len(nrow(pr)))
w(long(pr), "apple", "ratings.csv")
se <- matrix(as.numeric(unlist(e$apples_sh$senso)), nrow = nrow(pr),
             dimnames = list(NULL, colnames(e$apples_sh$senso)))   # a matrix column, not a plain frame
it <- data.frame(item = rownames(pr), se, check.names = FALSE)
colnames(it)[-1] <- paste0("senso_", colnames(se))
w(it, "apple", "items.csv")

# --- bread (cata): 6 breads x 161 consumers, CATA ticks, stated ideal --------------
e <- new.env(); load(file.path(raw, "cata/cata/data/bread.rda"), envir = e)
b <- e$bread
lk <- t(b$liking); colnames(lk) <- paste0("c", seq_len(ncol(lk))); rownames(lk) <- paste0("b", seq_len(nrow(lk)))
w(long(lk), "bread", "ratings.csv")
ca <- b$cata; attrs <- dimnames(ca)[[3]]
rows <- list()
for (j in seq_len(dim(ca)[2])) {
  d <- as.data.frame(ca[, j, ]); colnames(d) <- attrs
  rows[[j]] <- cbind(person = paste0("c", seq_len(nrow(d))), item = paste0("b", j), d)
}
w(do.call(rbind, rows), "bread", "posttaste.csv")   # each consumer's own ticks: post-taste
id <- as.data.frame(b$ideal.cata); colnames(id) <- paste0("ideal_", attrs)
w(cbind(person = paste0("c", seq_len(nrow(id))), id), "bread", "persons.csv")   # stated ideal: pre-taste

cat("extracted:", paste(list.files(out), collapse = ", "), "\n")
