import QtQuick
import qs.Commons

// A labelled reading with a bar beneath it, or a graph of the given heights (0 to 1).
Column {
  id: meter
  property color foreground: "transparent"
  property string fontFamily: ""
  property string label: ""
  property string value: ""
  property real fraction: 0
  property var heights: null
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
    width: parent.width
    implicitHeight: Style.space(meter.heights ? 12 : 6)

    Rectangle {
      id: track
      anchors.fill: parent
      radius: meter.heights ? Style.space(3) : height / 2
      color: Qt.rgba(meter.foreground.r, meter.foreground.g, meter.foreground.b, 0.12)
    }

    // The graph's columns touch, and stay clear of the track's rounded ends.
    Repeater {
      model: meter.heights ? meter.heights.length : 0

      Rectangle {
        required property int index
        readonly property real step: (track.width - track.radius * 2) / meter.heights.length
        x: Math.round(track.radius + index * step)
        width: Math.round(track.radius + (index + 1) * step) - x
        anchors.bottom: track.bottom
        height: track.height * meter.heights[index]
        color: meter.tint
      }
    }

    Rectangle {
      visible: !meter.heights
      anchors.left: track.left
      anchors.verticalCenter: track.verticalCenter
      height: track.height
      radius: track.radius
      color: meter.tint
      width: isNaN(meter.fraction) ? 0 : Math.max(track.height, track.width * Math.max(0, Math.min(1, meter.fraction)))

      Behavior on width { NumberAnimation { duration: Style.duration(240); easing.type: Easing.OutCubic } }
      Behavior on color { ColorAnimation { duration: Style.duration(200) } }
    }
  }
}
