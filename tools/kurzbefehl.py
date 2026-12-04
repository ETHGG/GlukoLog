#!/usr/bin/env python3
"""Erzeugt den unsignierten Kurzbefehl „GlukoLog Health“ (binäre plist).

Ablauf im Kurzbefehl, je Health-Typ:
  Health-Samples suchen (Typ, Startdatum in den letzten N Tagen, ggf. nach Tag gruppiert)
  Wiederholen mit jedem Objekt:  Text  „<Zeilenanfang> <Startdatum ISO 8601>; <Wert> <Einheit>“
  Ende Wiederholen
Am Ende: alle Zeilen als ein Text › In Zwischenablage kopieren › Mitteilung.

Aufruf (auf einem Mac):
  python3 tools/kurzbefehl.py GlukoLog-Health.unsigned.shortcut
  shortcuts sign --mode anyone --input GlukoLog-Health.unsigned.shortcut --output "GlukoLog Health.shortcut"
Die signierte Datei per AirDrop aufs iPhone schicken und öffnen. Sie nicht ins Repo legen:
die Signatur ist an das Apple-Konto gebunden, das signiert hat.
Optional: --types steps,active,resting,weight,glucose,sys,dia
"""
import plistlib
import sys
import uuid

ORC = "\uFFFC"

# (Schlüssel, Health-Typ im Kurzbefehl, Zeilenanfang für GlukoLog, nach Tag gruppieren, Tage)
TYPES = [
    ("steps", "Steps", "Schritte;", True, 7),
    ("active", "Active Energy", "Aktive kcal;", True, 7),
    ("resting", "Resting Heart Rate", "Ruhepuls;", False, 7),
    ("weight", "Weight", "Gewicht;", False, 30),
    ("glucose", "Blood Glucose", "Blutzucker;", False, 7),
    ("sys", "Systolic Blood Pressure", "Blutdruck systolisch;", False, 30),
    ("dia", "Diastolic Blood Pressure", "Blutdruck diastolisch;", False, 30),
]


def uid():
    return str(uuid.uuid4()).upper()


def utf16_len(s):
    return len(s.encode("utf-16-le")) // 2


def text(parts):
    """parts: Liste aus str und Anhang-dicts → WFTextTokenString."""
    s, att = "", {}
    for p in parts:
        if isinstance(p, str):
            s += p
        else:
            att[f"{{{utf16_len(s)}, 1}}"] = p
            s += ORC
    return {"Value": {"string": s, "attachmentsByRange": att}, "WFSerializationType": "WFTextTokenString"}


def out_ref(u, name, aggr=None):
    d = {"Type": "ActionOutput", "OutputUUID": u, "OutputName": name}
    if aggr:
        d["Aggrandizements"] = aggr
    return d


def repeat_item(aggr=None):
    d = {"Type": "Variable", "VariableName": "Repeat Item"}
    if aggr:
        d["Aggrandizements"] = aggr
    return d


def prop(name):
    return {"Type": "WFPropertyVariableAggrandizement", "PropertyName": name}


ISO = {"Type": "WFDateFormatVariableAggrandizement", "WFDateFormatStyle": "ISO 8601", "WFISO8601IncludeTime": True}


def attachment(ref):
    return {"Value": ref, "WFSerializationType": "WFTextTokenAttachment"}


def action(ident, params):
    return {"WFWorkflowActionIdentifier": ident, "WFWorkflowActionParameters": params}


def build(selected):
    actions, results = [], []
    actions.append(action("is.workflow.actions.comment", {
        "UUID": uid(),
        "WFCommentActionText": "GlukoLog: holt die Health-Werte der letzten Tage und kopiert sie als Text. "
                               "Danach GlukoLog öffnen › + › „Health holen“. Es wird nichts gesendet.",
    }))
    for key, hk, prefix, by_day, days in TYPES:
        if key not in selected:
            continue
        find = uid()
        p = {
            "UUID": find,
            "WFContentItemFilter": {
                "Value": {
                    "WFActionParameterFilterPrefix": 1,
                    "WFContentPredicateBoundedDate": False,
                    "WFActionParameterFilterTemplates": [
                        {"Bounded": True, "Operator": 4, "Property": "Type", "Removable": False,
                         "Values": {"Enumeration": {"Value": hk, "WFSerializationType": "WFStringSubstitutableState"}}},
                        {"Bounded": True, "Operator": 1001, "Property": "Start Date", "Removable": False,
                         "Values": {"Number": str(days), "Unit": 16}},
                    ],
                },
                "WFSerializationType": "WFContentPredicateTableTemplate",
            },
            "WFContentItemSortProperty": "Start Date",
            "WFContentItemSortOrder": "Oldest First",
        }
        if by_day:
            p["WFHKSampleFilteringGroupBy"] = "Day"
            p["WFHKSampleFilteringFillMissing"] = False
        actions.append(action("is.workflow.actions.filter.health.quantity", p))
        group = uid()
        actions.append(action("is.workflow.actions.repeat.each", {
            "UUID": uid(), "GroupingIdentifier": group, "WFControlFlowMode": 0,
            "WFInput": attachment(out_ref(find, "Health Samples")),
        }))
        line = uid()
        actions.append(action("is.workflow.actions.gettext", {
            "UUID": line,
            "WFTextActionText": text([prefix + " ", repeat_item([prop("Start Date"), ISO]), "; ",
                                      repeat_item([prop("Value")]), " ", repeat_item([prop("Unit")])]),
        }))
        end = uid()
        actions.append(action("is.workflow.actions.repeat.each", {
            "UUID": end, "GroupingIdentifier": group, "WFControlFlowMode": 2,
        }))
        results.append(end)
    parts = []
    for i, r in enumerate(results):
        if i:
            parts.append("\n")
        parts.append(out_ref(r, "Repeat Results"))
    all_text = uid()
    actions.append(action("is.workflow.actions.gettext", {"UUID": all_text, "WFTextActionText": text(parts)}))
    actions.append(action("is.workflow.actions.setclipboard", {
        "UUID": uid(), "WFInput": attachment(out_ref(all_text, "Text")),
    }))
    actions.append(action("is.workflow.actions.notification", {
        "UUID": uid(),
        "WFNotificationActionTitle": "GlukoLog",
        "WFNotificationActionBody": text(["Health-Werte kopiert. Jetzt GlukoLog öffnen › + › „Health holen“."]),
        "WFNotificationActionSound": False,
    }))
    return {
        "WFWorkflowName": "GlukoLog Health",
        "WFWorkflowActions": actions,
        "WFWorkflowImportQuestions": [],
        "WFWorkflowIcon": {"WFWorkflowIconGlyphNumber": 59511, "WFWorkflowIconStartColor": 4282601983},
        "WFWorkflowClientVersion": "2607.0.2",
        "WFWorkflowMinimumClientVersion": 900,
        "WFWorkflowMinimumClientVersionString": "900",
        "WFWorkflowHasShortcutInputVariables": False,
        "WFWorkflowInputContentItemClasses": [],
        "WFWorkflowOutputContentItemClasses": [],
        "WFWorkflowTypes": [],
    }


if __name__ == "__main__":
    out = sys.argv[1]
    sel = {t[0] for t in TYPES}
    if "--types" in sys.argv:
        sel = set(sys.argv[sys.argv.index("--types") + 1].split(","))
    with open(out, "wb") as f:
        plistlib.dump(build(sel), f, fmt=plistlib.FMT_BINARY)
    print("ok", out, sorted(sel))
