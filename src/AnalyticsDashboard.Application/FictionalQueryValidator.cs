using AnalyticsDashboard.Domain;

namespace AnalyticsDashboard.Application;

/// <summary>Validates persisted fictional shapes using trusted semantic metadata only.</summary>
public static class FictionalQueryValidator
{
    public const string SourceKey = "fictionalQuery";

    // The runtime allowlist stays independent of the parity test fixture and
    // customer dataset catalog. This is not an execution or provider mapping.
    private static readonly Dictionary<string, (DataSourceProvider Provider, string[] Groups, string? Measure)> Metadata =
        new(StringComparer.Ordinal)
        {
            ["sales"] = (DataSourceProvider.SqlServer, ["customer_id", "order_status", "service_tier"], "amount"),
            ["support"] = (DataSourceProvider.PostgreSql, ["customer_id", "order_status"], null),
            ["renewals"] = (DataSourceProvider.Elasticsearch, ["order_status"], "amount"),
            ["inventory"] = (DataSourceProvider.Sqlite, ["category"], "stock_value")
        };

    // Enumerate the actual approved runtime shapes for the bounded parity
    // test; return independent immutable definitions, never mutable metadata.
    internal static IEnumerable<FictionalQueryDefinition> ApprovedDefinitions()
    {
        foreach (var (dataset, metadata) in Metadata)
        foreach (var group in metadata.Groups)
        {
            yield return new(dataset, "bar", group, "count");
            if (metadata.Measure is not null)
                yield return new(dataset, "bar", group, "sum", metadata.Measure);
        }
    }

    public static void Validate(DashboardWidget widget)
    {
        var query = widget.QueryDefinition;
        if (query is null || widget.DatasetKey != SourceKey || widget.MetricKey != "query"
            || widget.DimensionKey != "query" || widget.Kind != VisualizationKind.Bar
            || widget.Appearance is not null || query.Visualization != "bar")
            throw Invalid();

        if (query.Dataset is null || !Metadata.TryGetValue(query.Dataset, out var approved)
            || !approved.Groups.Contains(query.GroupByDimension, StringComparer.Ordinal)
            || (query.Aggregate == "count" ? query.MeasureDimension is not null
                : query.Aggregate != "sum" || approved.Measure is null || query.MeasureDimension != approved.Measure))
            throw Invalid();

        var fields = approved.Groups.Select(group => new QueryField(group, QueryValueType.Text)).ToList();
        if (approved.Measure is not null)
            fields.Add(new QueryField(approved.Measure, QueryValueType.Number, Groupable: false));
        var dataset = new QueryDataset(query.Dataset, fields);
        var request = new QueryRequest(query.Dataset, Projection: [query.GroupByDimension],
            GroupBy: [query.GroupByDimension], Aggregates:
            [new QueryAggregate("result_value", query.Aggregate == "count"
                ? QueryAggregateFunction.Count : QueryAggregateFunction.Sum, query.MeasureDimension)]);
        try { QueryShapeValidator.Validate(approved.Provider, dataset, request); }
        catch (InvalidQueryException) { throw Invalid(); }
    }

    private static InvalidDashboardException Invalid() =>
        new("Unsupported bounded fictional query visualization definition.");
}
