import io

import pandas as pd
import pytest

from app.forecasting.io import PRODUCTS, DataValidationError, load_sales_csv

HEADER = "datum," + ",".join(PRODUCTS)


def csv(*rows: str, header: str = HEADER) -> io.StringIO:
    return io.StringIO("\n".join([header, *rows]) + "\n")


def row(date: str, value: str = "1") -> str:
    return ",".join([date] + [value] * len(PRODUCTS))


def test_parses_daily_dates_and_sorts():
    df = load_sales_csv(csv(row("1/3/2014", "2"), row("1/2/2014", "1")))
    assert list(df.columns) == list(PRODUCTS)
    assert df.index.name == "datum"
    assert list(df.index) == [pd.Timestamp("2014-01-02"), pd.Timestamp("2014-01-03")]
    assert df["M01AB"].tolist() == [1.0, 2.0]
    assert (df.dtypes == "float64").all()


def test_parses_hourly_dates():
    df = load_sales_csv(csv(row("1/2/2014 8:00"), row("1/2/2014 13:00")))
    assert list(df.index) == [pd.Timestamp("2014-01-02 08:00"), pd.Timestamp("2014-01-02 13:00")]


def test_parses_iso_dates():
    df = load_sales_csv(csv(row("2014-01-31"), row("2014-02-28")))
    assert df.index[1] == pd.Timestamp("2014-02-28")


def test_extra_columns_are_ignored():
    df = load_sales_csv(csv(row("1/2/2014") + ",2014,Thursday", header=HEADER + ",Year,Weekday Name"))
    assert list(df.columns) == list(PRODUCTS)


def test_missing_columns_are_named():
    header = "datum,M01AB,M01AE,N02BA,N02BE,N05B,R06"
    with pytest.raises(DataValidationError) as exc:
        load_sales_csv(csv("1/2/2014,1,1,1,1,1,1", header=header))
    msg = str(exc.value)
    assert "Missing required column(s): N05C, R03." in msg


def test_missing_date_column_is_named():
    with pytest.raises(DataValidationError, match=r"Missing required column\(s\): datum\."):
        load_sales_csv(csv(",".join(["1"] * len(PRODUCTS)), header=",".join(PRODUCTS)))


def test_bad_date_is_reported_with_row():
    with pytest.raises(DataValidationError) as exc:
        load_sales_csv(csv(row("1/2/2014"), row("2014/13/45")))
    assert "row 2: '2014/13/45'" in str(exc.value)


def test_non_numeric_value_is_reported():
    bad = "1/2/2014,abc," + ",".join(["1"] * (len(PRODUCTS) - 1))
    with pytest.raises(DataValidationError) as exc:
        load_sales_csv(csv(bad))
    assert "column 'M01AB' has non-numeric value(s): row 1: 'abc'" in str(exc.value)


def test_empty_cell_is_reported():
    bad = "1/2/2014,," + ",".join(["1"] * (len(PRODUCTS) - 1))
    with pytest.raises(DataValidationError, match=r"column 'M01AB' has 1 empty cell\(s\) \(row\(s\) 1\)"):
        load_sales_csv(csv(bad))


def test_fully_empty_rows_are_dropped():
    empty = "," * len(PRODUCTS)
    df = load_sales_csv(csv(row("1/2/2014"), empty, row("1/3/2014"), empty))
    assert len(df) == 2


def test_row_without_date_is_rejected():
    with pytest.raises(DataValidationError, match="empty 'datum'"):
        load_sales_csv(csv(row("1/2/2014"), row("")))


def test_duplicate_dates_are_rejected():
    with pytest.raises(DataValidationError, match="Duplicate dates"):
        load_sales_csv(csv(row("1/2/2014"), row("1/2/2014")))


def test_empty_file_is_rejected():
    with pytest.raises(DataValidationError, match="empty"):
        load_sales_csv(io.StringIO(""))


def test_header_only_is_rejected():
    with pytest.raises(DataValidationError, match="no data rows"):
        load_sales_csv(csv())


@pytest.mark.parametrize(
    "name, rows", [("salesdaily.csv", 2106), ("salesweekly.csv", 302), ("salesmonthly.csv", 70), ("saleshourly.csv", 50532)]
)
def test_sample_files_load(data_dir, name, rows):
    df = load_sales_csv(data_dir / name)
    assert len(df) == rows
    assert df.index.is_monotonic_increasing and df.index.is_unique
    assert not df.isna().any().any()
