import QtQuick
import QtQuick.Shapes
import qs.Commons

// A labelled reading with a graph of its last minute beneath it.
Column {
  id: meter
  property color foreground: "transparent"
  property string fontFamily: ""
  property string label: ""
  property string value: ""
  // Evenly spaced, oldest first, from 0 to 1. NaN where nothing is known.
  property var points: []
  property color tint: foreground

  width: parent.width
  spacing: Style.space(6)

  Item {
    width: parent.width
    implicitHeight: Math.max(meterLabel.implicitHeight, meterValue.implicitHeight)

    PlainText {
      id: meterLabel
      anchors.left: parent.left
      text: meter.label
      color: meter.foreground
      font.family: meter.fontFamily
      opacity: 0.6
      font.pixelSize: Style.font.bodySmall
    }

    PlainText {
      id: meterValue
      anchors.right: parent.right
      text: meter.value
      color: meter.tint
      font.family: meter.fontFamily
      font.pixelSize: Style.font.bodySmall
      font.bold: true
    }
  }

  Item {
    id: graph
    width: parent.width
    implicitHeight: Style.space(14)

    readonly property real lineWidth: 1.5
    property color tint: meter.tint
    Behavior on tint { ColorAnimation { duration: Style.duration(200) } }

    // The line and the area under it, as SVG paths. They stay clear of the track's corners, and
    // of its edges by half the line. The curve is flat at each point, so it can't pass 0 or 1.
    readonly property var paths: {
      var line = "", firstX = 0, lastX = 0, lastY = 0, count = 0
      var step = (width - track.radius * 2) / (meter.points.length - 1)
      for (var i = 0; i < meter.points.length; i++) {
        if (isNaN(meter.points[i])) continue
        var x = track.radius + i * step
        var y = lineWidth / 2 + (1 - meter.points[i]) * (height - lineWidth)
        var middle = (lastX + x) / 2
        line += count === 0 ? ["M", x, y].join(" ") : [" C", middle, lastY, middle, y, x, y].join(" ")
        if (count === 0) firstX = x
        lastX = x
        lastY = y
        count++
      }
      if (count < 2) return { line: "", area: "" }
      return { line: line, area: line + [" L", lastX, height, "L", firstX, height, "Z"].join(" ") }
    }

    Rectangle {
      id: track
      anchors.fill: parent
      radius: Style.space(3)
      color: Qt.rgba(meter.foreground.r, meter.foreground.g, meter.foreground.b, 0.12)
    }

    Shape {
      anchors.fill: parent
      preferredRendererType: Shape.CurveRenderer

      ShapePath {
        strokeWidth: -1
        fillColor: Qt.rgba(graph.tint.r, graph.tint.g, graph.tint.b, 0.35)
        PathSvg { path: graph.paths.area }
      }

      ShapePath {
        strokeWidth: graph.lineWidth
        strokeColor: graph.tint
        fillColor: "transparent"
        PathSvg { path: graph.paths.line }
      }
    }
  }
}
