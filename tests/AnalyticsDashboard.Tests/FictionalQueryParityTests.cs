using System.Text.Json;
using AnalyticsDashboard.Application;
using AnalyticsDashboard.Domain;

namespace AnalyticsDashboard.Tests;

public sealed class FictionalQueryParityTests
{
    private sealed record Dataset(string Id, string[] Groups, string? SumMeasure);
    private sealed record Rejected(string Dataset, string Group, string Aggregate, string Measure, string Visualization);
    private sealed record Contract(Dataset[] Datasets, Rejected Rejected);

    [Test]
    public void IndependentServerValidatorMatchesExpectedBoundedSemanticShapes()
    {
        var contract = JsonSerializer.Deserialize<Contract>(
            File.ReadAllText(Path.Combine(AppContext.BaseDirectory, "fictional-query-shapes.json")),
            new JsonSerializerOptions(JsonSerializerDefaults.Web))!;
        var approved = contract.Datasets.SelectMany(dataset => dataset.Groups.SelectMany(group =>
            dataset.SumMeasure is null
                ? new[] { new FictionalQueryDefinition(dataset.Id, "bar", group, "count") }
                : new[] { new FictionalQueryDefinition(dataset.Id, "bar", group, "count"),
                    new FictionalQueryDefinition(dataset.Id, "bar", group, "sum", dataset.SumMeasure) })).ToHashSet();

        // Detect added or removed runtime metadata, not just differences in a few examples.
        Assert.That(FictionalQueryValidator.ApprovedDefinitions(), Is.EquivalentTo(approved));
        var datasets = contract.Datasets.Select(dataset => dataset.Id).Append(contract.Rejected.Dataset);
        var groups = contract.Datasets.SelectMany(dataset => dataset.Groups).Append(contract.Rejected.Group).Distinct();
        var measures = contract.Datasets.Select(dataset => dataset.SumMeasure).Append(contract.Rejected.Measure).Distinct();

        foreach (var dataset in datasets)
        foreach (var group in groups)
        foreach (var aggregate in new[] { "count", "sum", contract.Rejected.Aggregate })
        foreach (var measure in measures)
        foreach (var visualization in new[] { "bar", contract.Rejected.Visualization })
        {
            var definition = new FictionalQueryDefinition(dataset, visualization, group, aggregate, measure);
            var widget = new DashboardWidget(Guid.Empty, "Parity test", VisualizationKind.Bar,
                FictionalQueryValidator.SourceKey, "query", "query", QueryDefinition: definition);
            if (approved.Contains(definition))
                Assert.DoesNotThrow(() => FictionalQueryValidator.Validate(widget), definition.ToString());
            else
                Assert.Throws<InvalidDashboardException>(() => FictionalQueryValidator.Validate(widget), definition.ToString());
        }
    }
}
