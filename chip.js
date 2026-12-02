function paint(canvas,fn){
 if(!canvas)return;
 const rect=canvas.getBoundingClientRect(), ratio=Math.min(window.devicePixelRatio||1,2);
 if(!rect.width||!rect.height)return;
 canvas.width=Math.round(rect.width*ratio);canvas.height=Math.round(rect.height*ratio);
 const c=canvas.getContext("2d");if(!c)return;c.scale(ratio,ratio);fn(c,rect.width,rect.height);
}
function neuralNetwork(ctx, width, height) {
  const scale = Math.min(width / 230, height / 132);
  ctx.translate(width / 2, height / 2);
  ctx.scale(scale, scale);

  const layers = [3, 5, 4, 2].map((size, column) =>
    Array.from({length:size}, (_, row) => ({
      x: (column - 1.5) * 56,
      y: (row - (size - 1) / 2) * 25
    }))
  );

  ctx.lineWidth = 1.1;
  for (let column = 1; column < layers.length; column++) {
    for (const source of layers[column - 1]) {
      for (const target of layers[column]) {
        ctx.strokeStyle = Math.abs(source.y - target.y) < 18 ? "#b49ad8" : "#775e968c";
        ctx.beginPath();
        ctx.moveTo(source.x, source.y);
        ctx.lineTo(target.x, target.y);
        ctx.stroke();
      }
    }
  }
  for (const node of layers.flat()) {
    const fill = ctx.createRadialGradient(node.x - 2, node.y - 2, .5, node.x, node.y, 6);
    fill.addColorStop(0, "#ecdbff");
    fill.addColorStop(.5, "#b99ad9");
    fill.addColorStop(1, "#6c5289");
    ctx.fillStyle = fill;
    ctx.strokeStyle = "#d4b5ed";
    ctx.beginPath();
    ctx.arc(node.x, node.y, 5.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
}
